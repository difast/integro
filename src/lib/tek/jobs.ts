import "server-only";
import { randomUUID } from "node:crypto";
import { tekQuery, tekTransaction } from "./db";
import { AdapterError, canRun, checkSource, collect, sourceInfo, type Source } from "./sources";
import { event, lockRecords, maintainRecords, refreshMatches, upsertCollected } from "./repository";
import { normalize } from "./model";

export type Job = { id: string; source_id: string; label: string; state: string; available_at: Date; started_at: Date | null;
  finished_at: Date | null; attempts: number; processed: number; inserted: number; duplicates: number; errors: number; message: string | null };
const safeMessage = (error: unknown) => error instanceof AdapterError ? error.message : "Не удалось получить или сохранить данные источника.";
export const sourceList = () => tekQuery<Source>("SELECT * FROM tek.sources ORDER BY adapter,label");
export const jobList = (source?: string) => tekQuery<Job>(`SELECT j.*,s.label FROM tek.jobs j JOIN tek.sources s ON s.id=j.source_id
  WHERE ($1::uuid IS NULL OR s.id=$1) ORDER BY coalesce(j.started_at,j.available_at) DESC,j.id LIMIT 60`,[source ?? null]);

export async function configureSource(input: { id?: string; label: string; code: string; minutes: number; channels: string[] }, actor: string) {
  const minimum = sourceInfo[input.code]?.minimum ?? 60;
  if (!Number.isInteger(input.minutes) || input.minutes < minimum || input.minutes>43200) throw new Error(`Интервал от ${minimum} до 43 200 минут.`);
  return tekTransaction(async db => {
    if (input.id) {
      const updated = await db.query(`UPDATE tek.sources SET label=$3,interval_minutes=$4,
        channels=CASE WHEN adapter='telegram' THEN $5 ELSE channels END WHERE id=$1 AND code=$2`,
        [input.id,input.code,input.label,input.minutes,input.channels]);
      if (!updated.rowCount) throw new Error("Источник не найден.");
    } else {
      const created = await db.query(`INSERT INTO tek.sources(code,label,adapter,interval_minutes)
        VALUES($1,$2,'feed',$3) ON CONFLICT(code) DO NOTHING`,[input.code,input.label,input.minutes]);
      if (!created.rowCount) throw new Error("Такой код уже используется.");
    }
    await event(db,actor,"Источник настроен",input.code);
  });
}

export async function controlSource(id: string, command: string, actor: string) {
  await tekTransaction(async db => {
    const [source] = (await db.query<Source>("SELECT * FROM tek.sources WHERE id=$1 FOR UPDATE",[id])).rows;
    if (!source || source.adapter === "import") throw new Error("Источник не найден.");
    if (["start","run","retry"].includes(command) && !canRun(source)) throw new Error("Сначала настройте доступ к источнику.");
    if (command === "start") {
      await db.query("UPDATE tek.sources SET enabled=true,failures=0,auto_start=false WHERE id=$1",[id]);
    } else if (command === "pause" || command === "stop") {
      await db.query("UPDATE tek.sources SET enabled=false,auto_start=false WHERE id=$1",[id]);
      await db.query(`UPDATE tek.jobs SET state='stopped',finished_at=now(),lease=NULL
        WHERE source_id=$1 AND (state='queued' OR ($2='stop' AND state='running'))`,[id,command]);
    } else if (command === "run" || command === "retry") {
      await db.query("UPDATE tek.sources SET auto_start=false WHERE id=$1",[id]);
      await db.query(`INSERT INTO tek.jobs(source_id,available_at)
        VALUES($1,greatest(now(),$2::timestamptz))
        ON CONFLICT (source_id) WHERE state IN ('queued','running') DO NOTHING`,[id,source.next_run]);
    }
    await event(db,actor,({start:"Расписание включено",pause:"Расписание приостановлено",stop:"Источник остановлен",run:"Запуск запланирован",retry:"Повтор запланирован"})[command] ?? command,source.code);
  });
}

export async function probeSource(id: string, actor: string) {
  const source = await tekTransaction(async db => {
    const [row] = (await db.query<Source>("SELECT * FROM tek.sources WHERE id=$1 FOR UPDATE",[id])).rows;
    if (!row || !canRun(row)) throw new Error("Источник не настроен.");
    const [recent] = (await db.query("SELECT 1 FROM tek.events WHERE action='Проверка подключения' AND detail=$1 AND at>now()-interval '1 minute' LIMIT 1",[row.code])).rows;
    if (recent) throw new Error("Повторите проверку через минуту.");
    await event(db,actor,"Проверка подключения",row.code);
    return row;
  });
  return checkSource(source);
}

export async function runWorker() {
  const lease = randomUUID();
  const claimed = await tekTransaction(async db => {
    if (!(await db.query<{ ok:boolean }>("SELECT pg_try_advisory_xact_lock(4812393) AS ok")).rows[0]?.ok) return null;
    await lockRecords(db);
    await maintainRecords(db);
    await refreshMatches(db);
    await db.query(`UPDATE tek.jobs SET state=CASE WHEN attempts>=3 THEN 'error' ELSE 'queued' END,
      available_at=now()+interval '1 minute', finished_at=CASE WHEN attempts>=3 THEN now() END,
      errors=errors+1, message='Обработка прервана',lease=NULL WHERE state='running' AND started_at<now()-interval '3 minutes'`);
    const sources = (await db.query<Source>("SELECT * FROM tek.sources WHERE adapter<>'import'")).rows;
    const runnable = sources.filter(canRun).map(source => source.id);
    if (!runnable.length) return null;
    const activated = await db.query<{ code:string }>(`UPDATE tek.sources SET enabled=true,auto_start=false
      WHERE id=ANY($1::uuid[]) AND auto_start AND NOT enabled AND failures=0 RETURNING code`,[runnable]);
    for (const source of activated.rows) await event(db,"worker","Расписание включено автоматически",source.code);
    await db.query(`INSERT INTO tek.jobs(source_id) SELECT id FROM tek.sources
      WHERE id=ANY($1::uuid[]) AND enabled AND next_run<=now() ON CONFLICT(source_id) WHERE state IN ('queued','running') DO NOTHING`,[runnable]);
    const [job] = (await db.query<{ id: string; source_id: string; attempts: number }>(`SELECT id,source_id,attempts FROM tek.jobs
      WHERE state='queued' AND source_id=ANY($1::uuid[]) AND available_at<=now() ORDER BY available_at,id FOR UPDATE SKIP LOCKED LIMIT 1`,[runnable])).rows;
    if (!job) return null;
    const [source] = (await db.query<Source>("SELECT * FROM tek.sources WHERE id=$1 FOR UPDATE SKIP LOCKED",[job.source_id])).rows;
    if (!source) return null;
    await db.query("UPDATE tek.jobs SET state='running',started_at=now(),lease=$2,attempts=attempts+1 WHERE id=$1",[job.id,lease]);
    await db.query("UPDATE tek.sources SET next_run=now()+make_interval(mins=>interval_minutes) WHERE id=$1",[source.id]);
    return { job,source };
  });
  if (!claimed) return { job:false };
  const { job,source } = claimed;
  try {
    const batch = await collect(source);
    return await tekTransaction(async db => {
      await lockRecords(db);
      await db.query("SELECT id FROM tek.sources WHERE id=$1 FOR UPDATE",[source.id]);
      const active = await db.query("SELECT 1 FROM tek.jobs WHERE id=$1 AND lease=$2 AND state='running' FOR UPDATE",[job.id,lease]);
      if (!active.rowCount) return { job:true, stopped:true };
      const totals = { inserted:0,duplicates:0,errors:batch.errors };
      for (const entry of batch.rows) {
        const raw = { ...entry.raw,sourceUrl:entry.url };
        try { normalize(entry.kind,raw); } catch { totals.errors++; continue; }
        const result = await upsertCollected(db,entry.kind,raw,{
          source:source.code, url:entry.url, externalId:entry.externalId,
        },source.adapter!=="snapshot");
        if (result.created) totals.inserted++; else totals.duplicates++;
      }
      await db.query("UPDATE tek.jobs SET state='done',finished_at=now(),lease=NULL,processed=$2,inserted=$3,duplicates=$4,errors=$5 WHERE id=$1",
        [job.id,batch.rows.length+batch.errors,totals.inserted,totals.duplicates,totals.errors]);
      await db.query(`UPDATE tek.sources SET failures=0,cursor=coalesce($2,cursor),
        enabled=enabled AND (adapter<>'snapshot' OR $3::boolean),
        next_run=CASE WHEN $3 THEN now() ELSE next_run END WHERE id=$1`,
        [source.id,batch.cursor ?? null,batch.more ?? false]);
      await event(db,"worker","Источник обработан",source.code);
      return { job:true,...totals };
    });
  } catch (error) {
    await tekTransaction(async db => {
      // Остановка источника берёт блокировки в том же порядке.
      await db.query("SELECT id FROM tek.sources WHERE id=$1 FOR UPDATE",[source.id]);
      const live = await db.query("SELECT 1 FROM tek.jobs WHERE id=$1 AND lease=$2 AND state='running' FOR UPDATE",[job.id,lease]);
      if (!live.rowCount) return;
      const interval = source.adapter==="snapshot" ? 60 : source.interval_minutes*60;
      const wait = Math.max(interval, (error instanceof AdapterError ? error.retryAfter : 0), 60 * 2 ** job.attempts);
      const retry = job.attempts < 2;
      await db.query(`UPDATE tek.jobs SET state=$2,available_at=now()+make_interval(secs=>$3),
        lease=NULL,errors=errors+1,message=$4,finished_at=CASE WHEN $2='error' THEN now() END
        WHERE id=$1`,[job.id,retry ? "queued" : "error",wait,safeMessage(error)]);
      await db.query(`UPDATE tek.sources SET next_run=greatest(next_run,now()+make_interval(secs=>$2)),
        failures=failures+1,enabled=enabled AND failures+1<3 WHERE id=$1`,[source.id,wait]);
      await event(db,"worker","Ошибка источника",source.code);
    });
    return { job:true,error:safeMessage(error) };
  }
}
