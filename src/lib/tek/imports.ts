import "server-only";
import { tekTransaction, tekQuery } from "./db";
import { type Grid, mappedRow } from "./files";
import { normalize, type Kind } from "./model";
import { duplicateCandidates, event, lockRecords, upsertCollected } from "./repository";

type Batch = { id: string; actor: string; kind: Kind; source: string; state: string; payload: Grid | null;
  summary: { processed?: number; inserted?: number; duplicates?: number; errors?: number; retained?: number; undone?: number }; created_at: Date };
export async function stage(kind: Kind, source: string, actor: string, payload: Grid) {
  const [batch] = await tekQuery<{ id: string }>("INSERT INTO tek.imports(kind,source,actor,payload) VALUES($1,$2,$3,$4) RETURNING id",[kind,source,actor,payload]);
  return batch!.id;
}
export async function batches() {
  return tekQuery<Batch>("SELECT id,actor,kind,source,state,summary,created_at FROM tek.imports ORDER BY created_at DESC LIMIT 40");
}
export async function getBatch(id: string, actor: string) {
  const [row] = await tekQuery<Batch>("SELECT * FROM tek.imports WHERE id=$1 AND actor=$2 AND state='preview' AND created_at>now()-interval '1 day'",[id,actor]);
  return row;
}
export async function previewImport(id: string, actor: string, mapping: Record<string, number>) {
  return tekTransaction(async db => {
    const [row] = (await db.query<Batch>("SELECT * FROM tek.imports WHERE id=$1 AND actor=$2 AND state='preview' AND created_at>now()-interval '1 day'",[id,actor])).rows;
    if (!row?.payload) throw new Error("Предпросмотр устарел.");
    const sample = [];
    const seen = new Set<string>();
    for (const cells of row.payload.rows.slice(0,10)) {
      const raw = mappedRow(row.kind,cells,mapping);
      try {
        const entry = normalize(row.kind,raw);
        const duplicate = entry.keys.some(key => seen.has(key)) ||
          (await duplicateCandidates(db,row.kind,entry.keys,{ source:row.source,url:entry.data.sourceUrl })).length > 0;
        for (const key of entry.keys) seen.add(key);
        sample.push({ name:entry.name, data:entry.data, status:duplicate ? "Возможный дубль" : "Будет добавлена" });
      } catch { sample.push({ name:raw.name, data:{}, status:"Некорректная запись" }); }
    }
    return sample;
  });
}
export async function applyImport(id: string, actor: string, mapping: Record<string, number>) {
  return tekTransaction(async db => {
    await lockRecords(db);
    const [batch] = (await db.query<Batch>("SELECT * FROM tek.imports WHERE id=$1 AND actor=$2 AND created_at>now()-interval '1 day' FOR UPDATE",[id,actor])).rows;
    if (batch?.state === "applied") return batch.summary;
    if (!batch?.payload || batch.state !== "preview") throw new Error("Импорт недоступен или уже отменён.");
    if (!Number.isInteger(mapping.name) || mapping.name! < 0 || mapping.name! >= batch.payload.headers.length) throw new Error("Сопоставьте колонку с названием.");
    const summary = { processed:batch.payload.rows.length, inserted:0, duplicates:0, errors:0 };
    for (const row of batch.payload.rows) {
      const raw = mappedRow(batch.kind,row,mapping);
      let normalized;
      try { normalized = normalize(batch.kind,raw); } catch { summary.errors++; continue; }
      const result = await upsertCollected(db,batch.kind,raw,{source:batch.source,url:normalized.data.sourceUrl},false);
      if (!result.created) { summary.duplicates++; continue; }
      await db.query("INSERT INTO tek.import_items(import_id,record_id,revision) VALUES($1,$2,$3)",[id,result.created.id,result.created.revision]);
      summary.inserted++;
    }
    await db.query("UPDATE tek.imports SET state='applied',payload=NULL,summary=$2 WHERE id=$1",[id,summary]);
    await event(db,actor,"Импорт выполнен",id);
    return summary;
  });
}
export async function undoImport(id: string, actor: string, owner: boolean) {
  return tekTransaction(async db => {
    await lockRecords(db);
    const [batch] = (await db.query<Batch>("SELECT * FROM tek.imports WHERE id=$1 AND state='applied' FOR UPDATE",[id])).rows;
    if (!batch || (!owner && batch.actor!==actor)) throw new Error("Импорт недоступен.");
    const deleted = await db.query(`DELETE FROM tek.records r USING tek.import_items i WHERE i.import_id=$1
      AND i.record_id=r.id AND i.revision=r.revision
      AND (SELECT count(*) FROM tek.origins o WHERE o.record_id=r.id)<=1
      AND NOT EXISTS(SELECT 1 FROM tek.trips t WHERE r.id IN (t.customer,t.carrier))`,[id]);
    const undone = deleted.rowCount ?? 0;
    const [remaining] = (await db.query<{ total: number }>("SELECT count(*)::int AS total FROM tek.import_items WHERE import_id=$1",[id])).rows;
    const summary = { ...batch.summary, undone, retained:remaining?.total ?? 0 };
    await db.query("UPDATE tek.imports SET state='undone',summary=$2 WHERE id=$1",[id,summary]);
    await event(db,actor,"Импорт отменён",id);
    return summary;
  });
}
