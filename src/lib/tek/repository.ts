import "server-only";
import type { PoolClient } from "pg";
import { tekQuery, tekTransaction } from "./db";
import { identityKeys, isConfirmable, normalize, statesForRecord, today, type Data, type Kind, type Status } from "./model";

export type RecordRow = { id: string; kind: Kind; name: string; data: Data; state: Status; verified_at: Date | null;
  verified_by: string | null; checked_at: Date | null; favorite: boolean; conflict: boolean; revision: number; created_at: Date; updated_at: Date };
export type Filters = { q: string; region: string; classification: string; state: string; favorite: boolean; sort: string; page: number };
const pageSize = 25;
const eligible = "state='current' AND NOT conflict AND (expires_at IS NULL OR expires_at > now())";

export async function event(db: PoolClient, actor: string, action: string, detail = "") {
  await db.query("INSERT INTO tek.events(actor,action,detail) VALUES($1,$2,$3)", [actor,action,detail.slice(0,200)]);
}
export async function list(kind: Kind, filters: Filters, verified = false, limit = pageSize + 1) {
  const { q, region, classification, state, favorite, sort, page } = filters;
  const order = sort === "rate" ? "nullif(data->>'rate','')::numeric DESC NULLS LAST, created_at DESC"
    : sort === "name" ? "name,created_at DESC" : "created_at DESC";
  return tekQuery<RecordRow>(`SELECT * FROM tek.records WHERE kind=$1
      AND ($2='' OR strpos(lower(concat_ws(' ',name,data->>'inn',data->>'ogrn',data->>'from',data->>'to',data->>'city',data->>'cargo')),lower($2))>0)
      AND ($3='' OR lower(data->>'region')=lower($3) OR ($3='priority' AND (
        lower(data->>'region') IN ('москва','московская область','мособласть','мо') OR lower(data->>'city')='москва')))
      AND ($4='' OR data->>'industry'=$4 OR $4=ANY(string_to_array(data->>'fleet',',')) OR data->>'body'=$4)
      AND ($5='' OR ($5='review' AND (state='review' OR conflict)) OR ($5='current' AND ${eligible}) OR ($5='archived' AND state='archived'))
      AND (NOT $6::boolean OR favorite)
      ${verified ? `AND verified_at IS NOT NULL AND ${eligible}` : ""}
      ORDER BY ${order},id LIMIT $7 OFFSET $8`,
    [kind,q,region,classification,state,favorite,limit,(page - 1) * pageSize]);
}
export async function record(id: string, kind: Kind) {
  const [row] = await tekQuery<RecordRow>("SELECT * FROM tek.records WHERE id=$1 AND kind=$2", [id,kind]);
  if (!row) return null;
  const [origins, history] = await Promise.all([
    tekQuery<{ source: string; url: string | null; seen_at: Date }>("SELECT source,url,seen_at FROM tek.origins WHERE record_id=$1 ORDER BY seen_at DESC LIMIT 30", [id]),
    tekQuery<{ id: string; note: string; actor: string; at: Date }>("SELECT id,note,actor,at FROM tek.history WHERE record_id=$1 ORDER BY id DESC LIMIT 40", [id]),
  ]);
  return { row, origins, history };
}

type Origin = { source: string; externalId?: string; url?: string };
function expiry(kind: Kind, data: Data) {
  return kind === "loads" ? data.pickup ?? null : kind === "vehicles" ? data.available ?? null : null;
}
const originKey = (kind: Kind, origin: Origin) => {
  const external = origin.externalId || origin.url;
  return external ? `${kind}:${external}` : "";
};
async function attach(db: PoolClient, kind: Kind, id: string, origin: Origin) {
  await db.query(`INSERT INTO tek.origins(record_id,source,external_id,url) VALUES($1,$2,$3,$4)
    ON CONFLICT(record_id,source,external_id) DO UPDATE SET seen_at=now(),url=coalesce(EXCLUDED.url,tek.origins.url)`,
    [id,origin.source,originKey(kind,origin),origin.url ?? null]);
}
export async function lockRecords(db: PoolClient) {
  await db.query("SELECT pg_advisory_xact_lock(4812392)");
}

export async function duplicateCandidates(db: PoolClient, kind: Kind, keys: string[], origin: Origin, id?: string) {
  const external = originKey(kind,origin);
  const { rows } = await db.query<RecordRow>(`SELECT r.* FROM tek.records r WHERE r.kind=$1 AND ($5::uuid IS NULL OR r.id<>$5)
    AND (r.keys && $2::text[] OR ($3<>'' AND EXISTS(SELECT 1 FROM tek.origins o WHERE o.record_id=r.id AND source=$4 AND external_id=$3)))`,
    [kind,keys,external,origin.source,id ?? null]);
  return rows;
}

export async function upsertCollected(db: PoolClient, kind: Kind, raw: Record<string, unknown>, origin: Origin, merge: boolean) {
  const normalized = normalize(kind,raw);
  const { name, data, keys } = normalized;
  const duplicates = await duplicateCandidates(db,kind,keys,origin);
  if (duplicates.length) {
    if (!merge) return { duplicate: true };
    const [existing] = duplicates;
    if (!existing || duplicates.length > 1) {
      await db.query("UPDATE tek.records SET conflict=true, revision=revision+1, updated_at=now() WHERE id=ANY($1::uuid[]) AND NOT conflict", [duplicates.map(row => row.id)]);
      return { duplicate: true };
    }
    const distinct = ["inn","ogrn","from","to","pickup","available","tons","rate","vat"].some(key =>
      data[key] && existing.data[key] && data[key] !== existing.data[key]);
    const combined = { ...data, ...existing.data };
    if ((distinct && !existing.conflict) || Object.keys(combined).length !== Object.keys(existing.data).length) {
      await db.query(`UPDATE tek.records SET data=$2,keys=$3,conflict=conflict OR $4,revision=revision+1,updated_at=now() WHERE id=$1`,
        [existing.id,combined,identityKeys(kind,existing.name,combined),distinct]);
    }
    await attach(db,kind,existing.id,origin);
    return { duplicate: true };
  }
  const [created] = (await db.query<{ id: string; revision: number }>(`INSERT INTO tek.records(kind,name,data,keys,expires_at)
    VALUES($1,$2,$3,$4, ($5::date+1)::timestamp AT TIME ZONE 'Europe/Moscow') RETURNING id,revision`,
    [kind,name,data,keys,expiry(kind,data)])).rows;
  await attach(db,kind,created!.id,origin);
  return { duplicate: false, created: created! };
}

export async function saveRecord(kind: Kind, raw: Data, actor: string, id?: string, revision?: number) {
  const normalized = normalize(kind,raw);
  if ((raw.contact || raw.position) && !normalized.data.contactBasis) throw new Error("Укажите основание обработки персонального контакта.");
  return tekTransaction(async db => {
    await lockRecords(db);
    const origin = { source: "manual", url: normalized.data.sourceUrl };
    if (!id) {
      const outcome = await upsertCollected(db,kind,raw,origin,false);
      if (!outcome.created) throw new Error("Похожая запись уже есть. Проверьте ИНН, ОГРН, телефон, домен или ссылку.");
      await event(db,actor,"Запись добавлена",outcome.created.id);
      return outcome.created.id;
    }
    const { name, data, keys } = normalized;
    if ((await duplicateCandidates(db,kind,keys,origin,id)).length) throw new Error("Идентификаторы совпадают с другой записью.");
    const updated = await db.query(`UPDATE tek.records
      SET name=$4,data=$5,keys=$6,expires_at=($7::date+1)::timestamp AT TIME ZONE 'Europe/Moscow',
          state=CASE WHEN state='archived' THEN state ELSE 'review' END,
          verified_at=NULL,verified_by=NULL,confirmed_at=NULL,revision=revision+1,updated_at=now(),conflict=false
      WHERE id=$1 AND kind=$2 AND revision=$3`, [id,kind,revision,name,data,keys,expiry(kind,data)]);
    if (!updated.rowCount) throw new Error("Запись изменилась. Откройте её снова.");
    await attach(db,kind,id,origin);
    await event(db,actor,"Запись исправлена",id);
    return id;
  });
}

export async function reviewRecord(id: string, revision: number, command: string, actor: string) {
  return tekTransaction(async db => {
    await lockRecords(db);
    const [row] = (await db.query<RecordRow>("SELECT * FROM tek.records WHERE id=$1 AND revision=$2 FOR UPDATE", [id,revision])).rows;
    if (!row) throw new Error("Запись изменилась. Откройте её снова.");
    if (command === "delete") {
      const used = await db.query("SELECT 1 FROM tek.trips WHERE customer=$1 OR carrier=$1 LIMIT 1",[id]);
      if (used.rowCount) throw new Error("Сначала исправьте перевозки, связанные с этой карточкой.");
      await db.query("DELETE FROM tek.records WHERE id=$1",[id]);
    } else if (command === "favorite") {
      await db.query("UPDATE tek.records SET favorite=NOT favorite,revision=revision+1 WHERE id=$1",[id]);
    } else {
      const current = command !== "archive";
      const verified = command === "verify";
      if (current && (!isConfirmable(row.kind,row.data) || row.conflict)) throw new Error("Сначала заполните опорные поля и разрешите противоречия в карточке.");
      if (current && statesForRecord(row.kind) && (expiry(row.kind,row.data) ?? "") < today()) {
        throw new Error("Дата предложения уже прошла. Уточните её перед подтверждением.");
      }
      if (current && verified && (row.kind !== "carriers" || !row.data.inn && !row.data.ogrn ||
          row.data.documents !== "checked" || row.data.counterpartyCheck !== "checked")) {
        throw new Error("Для ручной проверки нужны реквизиты и отметки о проверке документов и контрагента.");
      }
      await db.query(`UPDATE tek.records SET state=$2,checked_at=now(),confirmed_at=CASE WHEN $2='current' THEN now() ELSE confirmed_at END,updated_at=now(),revision=revision+1,
        verified_at=CASE WHEN $3 THEN now() WHEN $2='archived' THEN NULL ELSE verified_at END,
        verified_by=CASE WHEN $3 THEN $4 WHEN $2='archived' THEN NULL ELSE verified_by END WHERE id=$1`,
        [id,current ? "current" : "archived",verified,actor]);
    }
    await event(db,actor,({ delete: "Запись удалена", favorite: "Избранное обновлено", archive: "Запись архивирована", verify: "Перевозчик проверен", confirm: "Актуальность подтверждена" })[command] ?? command,id);
    return row.kind;
  });
}

export async function addHistory(id: string, actor: string, note: string) {
  await tekTransaction(async db => {
    await db.query("INSERT INTO tek.history(record_id,actor,note) VALUES($1,$2,$3)", [id,actor,note]);
    await db.query("UPDATE tek.records SET revision=revision+1,updated_at=now() WHERE id=$1",[id]);
    await event(db,actor,"Добавлена запись взаимодействия",id);
  });
}

export async function maintainRecords(db: PoolClient) {
  const expired = await db.query("UPDATE tek.records SET state='archived',revision=revision+1,updated_at=now() WHERE state<>'archived' AND expires_at<=now()");
  if (expired.rowCount) await event(db,"worker","Просроченные предложения архивированы",String(expired.rowCount));
  const stale = await db.query(`UPDATE tek.records SET state='review',verified_at=NULL,verified_by=NULL,revision=revision+1
    WHERE kind IN ('customers','carriers') AND state='current' AND checked_at < now()-interval '30 days'`);
  if (stale.rowCount) await event(db,"worker","Контакты требуют повторной проверки",String(stale.rowCount));
  await db.query("DELETE FROM tek.imports WHERE state='preview' AND created_at < now()-interval '1 day'");
}

export async function refreshMatches(db: PoolClient) {
  await db.query(`
    CREATE TEMP TABLE tek_ranked ON COMMIT DROP AS
    WITH pairs AS (
      SELECT l.id AS load, v.id AS vehicle,
        40 + CASE WHEN lower(trim(v.data->>'to'))=lower(trim(l.data->>'to')) THEN 15 ELSE 0 END
        + CASE WHEN v.data->>'available'=l.data->>'pickup' THEN 10 ELSE 0 END
        + CASE WHEN c.verified_at IS NOT NULL AND NOT c.conflict AND c.state='current' THEN 20 ELSE 0 END
        + CASE WHEN l.data ? 'delay' AND v.data ? 'delay' AND (l.data->>'delay')::numeric <= (v.data->>'delay')::numeric THEN 10 ELSE 0 END
        + CASE WHEN l.data ? 'rate' AND v.data ? 'rate' AND (l.data->>'rate')::numeric > (v.data->>'rate')::numeric THEN 5 ELSE 0 END AS score,
        (CASE WHEN lower(trim(v.data->>'to'))=lower(trim(l.data->>'to'))
          THEN (l.data->>'rate')::numeric - (v.data->>'rate')::numeric END)::numeric(14,2) AS profit
      FROM tek.records l
      JOIN LATERAL (
        SELECT candidate.* FROM tek.records candidate
         WHERE candidate.kind='vehicles' AND candidate.state='current' AND NOT candidate.conflict
           AND candidate.expires_at>now()
           AND lower(trim(candidate.data->>'from'))=lower(trim(l.data->>'from'))
           AND candidate.data->>'available' BETWEEN to_char((l.data->>'pickup')::date-3,'YYYY-MM-DD') AND l.data->>'pickup'
           AND l.data ? 'tons' AND (candidate.data->>'tons')::numeric >= (l.data->>'tons')::numeric
           AND (NOT (l.data ? 'volume') OR (candidate.data->>'volume')::numeric >= (l.data->>'volume')::numeric)
           AND (NOT (l.data ? 'body') OR candidate.data->>'body'=l.data->>'body')
           AND (NOT (candidate.data ? 'cargo') OR lower(candidate.data->>'cargo')=lower(l.data->>'cargo'))
           AND (NOT (candidate.data ? 'to') OR lower(trim(candidate.data->>'to'))=lower(trim(l.data->>'to')))
         ORDER BY candidate.data->>'available' DESC,candidate.id LIMIT 30
      ) v ON true
      LEFT JOIN tek.records c ON c.id::text=v.data->>'carrierId' AND c.kind='carriers'
      WHERE l.kind='loads' AND l.state='current' AND NOT l.conflict AND l.expires_at>now()
    )
    SELECT * FROM pairs;
    DELETE FROM tek.matches m WHERE NOT EXISTS(SELECT 1 FROM tek_ranked t WHERE (t.load,t.vehicle)=(m.load,m.vehicle));
    INSERT INTO tek.matches(load,vehicle,score,profit) SELECT load,vehicle,score,profit FROM tek_ranked
      ON CONFLICT(load,vehicle) DO UPDATE SET score=EXCLUDED.score,profit=EXCLUDED.profit;
  `);
}
export async function matches(load?: string) {
  return tekQuery<{ load: string; vehicle: string; title: string; transport: string; carrier_id: string | null; score: number; profit: string | null; found_at: Date; seen: boolean }>(
    `SELECT m.*,l.name AS title,v.name AS transport,v.data->>'carrierId' AS carrier_id FROM tek.matches m
    JOIN tek.records l ON l.id=m.load JOIN tek.records v ON v.id=m.vehicle
    WHERE ($1::uuid IS NULL OR m.load=$1) AND l.expires_at>now() AND v.expires_at>now()
      AND l.state='current' AND v.state='current' AND NOT l.conflict AND NOT v.conflict
    ORDER BY m.score DESC,m.profit DESC NULLS LAST,m.found_at DESC LIMIT 50`, [load ?? null]);
}
