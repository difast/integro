import "server-only";
import { tekQuery, tekTransaction } from "./db";
import { day, isId, kpis, number, today, type Kind } from "./model";
import { event } from "./repository";

export async function settings() {
  const [row] = await tekQuery<{ started: string; markup: string; targets: Record<string,number[]> }>(
    "SELECT started::text,markup::text,targets FROM tek.settings");
  return row!;
}
export async function saveSettings(started: string, markup: number | null, targets: Record<string,number[]>, actor: string) {
  if (!day(started) || markup === null || markup < 0 || markup>9999) throw new Error("Проверьте дату начала и наценку.");
  await tekTransaction(async db => {
    await db.query("UPDATE tek.settings SET started=$1,markup=$2,targets=$3",[started,markup,targets]);
    await event(db,actor,"Целевые показатели обновлены");
  });
}
type Trip = { id: string; customer: string; carrier: string | null; client_name: string; carrier_name: string | null;
  completed_on: string; revenue: string; carrier_cost: string; other_costs: string | null; note: string; revision: number };
export const trips = () => tekQuery<Trip>(`SELECT t.*,t.completed_on::text,c.name AS client_name,v.name AS carrier_name
  FROM tek.trips t JOIN tek.records c ON c.id=t.customer LEFT JOIN tek.records v ON v.id=t.carrier ORDER BY completed_on DESC,t.id LIMIT 50`);

export async function saveTrip(input: { id: string; revision?: number; customer: string; carrier: string; completed: string; revenue: string; cost: string; others: string; note: string }, actor: string) {
  const money = (value: string) => /^\d{1,12}(?:[.,]\d{1,2})?$/u.test(value) ? number(value.replace(",",".")) : null;
  const revenue = money(input.revenue), cost = money(input.cost), other = input.others ? money(input.others) : null;
  if (!isId(input.id) || !isId(input.customer) || (input.carrier && !isId(input.carrier)) || !day(input.completed) || input.completed > today() ||
    revenue === null || cost === null || (input.others && other === null)) throw new Error("Проверьте контрагентов, дату завершения и суммы.");
  await tekTransaction(async db => {
    const types = (await db.query<{ id: string; kind: Kind }>("SELECT id,kind FROM tek.records WHERE id=$1 OR id=$2",[input.customer,input.carrier || null])).rows;
    if (!types.some(row => row.id===input.customer && row.kind==="customers") ||
      (input.carrier && !types.some(row => row.id===input.carrier && row.kind==="carriers"))) throw new Error("Выберите заказчика и перевозчика из баз ТЭК.");
    const params = [input.id,input.customer,input.carrier || null,input.completed,revenue,cost,other,input.note.slice(0,500)];
    if (input.revision) {
      const result = await db.query(`UPDATE tek.trips SET customer=$2,carrier=$3,completed_on=$4,revenue=$5,carrier_cost=$6,other_costs=$7,note=$8,revision=revision+1
        WHERE id=$1 AND revision=$9 RETURNING id`,[...params,input.revision]);
      if (!result.rowCount) throw new Error("Перевозка изменилась. Обновите страницу.");
    } else {
      const result = await db.query(`INSERT INTO tek.trips(id,customer,carrier,completed_on,revenue,carrier_cost,other_costs,note)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(id) DO NOTHING`,params);
      if (!result.rowCount) throw new Error("Перевозка с этим ID уже сохранена.");
    }
    await event(db,actor,"Перевозка сохранена",input.id);
  });
}
export async function removeTrip(id: string, revision: number, actor: string) {
  await tekTransaction(async db => {
    if (!(await db.query("DELETE FROM tek.trips WHERE id=$1 AND revision=$2 RETURNING id",[id,revision])).rowCount) throw new Error("Перевозка изменилась.");
    await event(db,actor,"Перевозка удалена",id);
  });
}

export const filterPeriod = (from: string, to: string) => {
  const end = day(to) ? to : today();
  const begin = day(from) ? from : end.slice(0,7)+"-01";
  return begin <= end ? { from:begin,to:end } : { from:end,to:begin };
};
const audited = "state='current' AND NOT conflict AND (expires_at IS NULL OR expires_at>now())";
const localDay = "(created_at AT TIME ZONE 'Europe/Moscow')::date";
export async function dashboard(phase: number, from: string, to: string) {
  const setup = await settings();
  const period = (await tekQuery<{ from: string; before: string }>(`SELECT
    greatest($1::date,(date_trunc('month',$1::date)+make_interval(months=>$2))::date)::text AS "from",
    (date_trunc('month',$1::date)+make_interval(months=>$2+1))::date::text AS "before"`,
    [setup.started,phase-1]))[0]!;
  const [counts, facts, observations, groups, timeline, sources, matchStats, rateStats] = await Promise.all([
    tekQuery<{ customers:number; carriers:number; verified:number; active:number; loads:number; vehicles:number; load_day:number; day:number; week:number; month:number; phase_customers:number; phase_carriers:number; phase_verified:number; phase_active:number }>(`SELECT
      count(*) FILTER(WHERE kind='customers')::int AS customers,
      count(*) FILTER(WHERE kind='carriers')::int AS carriers,
      count(*) FILTER(WHERE kind='carriers' AND verified_at IS NOT NULL)::int AS verified,
      count(*) FILTER(WHERE kind='customers' AND data->>'relationship'='active')::int AS active,
      count(*) FILTER(WHERE kind='loads')::int AS loads,count(*) FILTER(WHERE kind='vehicles')::int AS vehicles,
      count(*) FILTER(WHERE kind='loads' AND ${localDay}=$1::date)::int AS load_day,
      count(*) FILTER(WHERE kind='customers' AND ${localDay}=$1::date)::int AS day,
      count(*) FILTER(WHERE kind='customers' AND ${localDay} BETWEEN $1::date-6 AND $1::date)::int AS week,
      count(*) FILTER(WHERE kind='customers' AND ${localDay} BETWEEN $1::date-29 AND $1::date)::int AS month,
      count(*) FILTER(WHERE kind='customers' AND ${localDay}<$2::date)::int AS phase_customers,
      count(*) FILTER(WHERE kind='carriers' AND ${localDay}<$2::date)::int AS phase_carriers,
      count(*) FILTER(WHERE kind='carriers' AND verified_at IS NOT NULL AND ${localDay}<$2::date)::int AS phase_verified,
      count(*) FILTER(WHERE kind='customers' AND data->>'relationship'='active' AND ${localDay}<$2::date)::int AS phase_active
      FROM tek.records WHERE ${audited}`,[today(),period.before]),
    tekQuery<{ trips: number; check: string | null; turnover: string | null; gross: string | null; net: string | null; margin: string | null; profit: string | null; markup: string | null }>(`SELECT count(*)::int AS trips,
      avg(revenue) AS check,sum(revenue) AS turnover,sum(revenue-carrier_cost) AS gross,
      CASE WHEN count(*)=count(other_costs) THEN sum(revenue-carrier_cost-other_costs) END AS net,
      sum(revenue-carrier_cost)*100/nullif(sum(revenue),0) AS margin,
      avg(revenue-carrier_cost) AS profit,avg((revenue-carrier_cost)*100/nullif(carrier_cost,0)) AS markup
      FROM tek.trips WHERE completed_on>=$1 AND completed_on<$2`,[period.from,period.before]),
    market(from,to),
    tekQuery<{ kind: string; label: string; total: number }>(`SELECT kind,label,count(*)::int AS total FROM (
      SELECT CASE r.kind WHEN 'customers' THEN 'industry' WHEN 'carriers' THEN 'region' ELSE 'capacity' END AS kind,
        CASE r.kind WHEN 'customers' THEN data->>'industry' WHEN 'carriers' THEN data->>'region' ELSE
          CASE WHEN (data->>'tons')::numeric>=20 THEN '20 т и выше' WHEN (data->>'tons')::numeric>=10 THEN '10–19,99 т'
            WHEN (data->>'tons')::numeric>=5 THEN '5–9,99 т' WHEN (data->>'tons')::numeric>=1.5 THEN '1,5–4,99 т' END END AS label
      FROM tek.records r WHERE ${audited} AND kind IN ('customers','carriers','vehicles')
      UNION ALL SELECT 'fleet',data->>'primaryFleet' FROM tek.records WHERE ${audited} AND kind='carriers' AND verified_at IS NOT NULL
    ) t WHERE label IS NOT NULL GROUP BY kind,label ORDER BY kind,total DESC,label`),
    tekQuery<{ period: string; customers: number; carriers: number; loads: number }>(`SELECT to_char(${localDay},'YYYY-MM') AS period,
      count(*) FILTER(WHERE kind='customers')::int AS customers,count(*) FILTER(WHERE kind='carriers')::int AS carriers,
      count(*) FILTER(WHERE kind='loads')::int AS loads FROM tek.records WHERE ${audited} AND ${localDay} BETWEEN $1 AND $2
      GROUP BY 1 ORDER BY 1 LIMIT 36`,[from,to]),
    tekQuery<{ source: string; processed: number; inserted: number; duplicates: number; errors: number }>(`SELECT s.label AS source,
      sum(j.processed)::int AS processed,sum(j.inserted)::int AS inserted,sum(j.duplicates)::int AS duplicates,sum(j.errors)::int AS errors
      FROM tek.jobs j JOIN tek.sources s ON s.id=j.source_id WHERE (j.started_at AT TIME ZONE 'Europe/Moscow')::date BETWEEN $1 AND $2
      GROUP BY s.label ORDER BY inserted DESC,s.label`,[from,to]),
    tekQuery<{ count: number; unread: number; potential: string | null }>(`SELECT count(*)::int AS count,
      count(*) FILTER(WHERE unseen)::int AS unread,sum(profit) AS potential FROM (
      SELECT max(m.profit) AS profit,bool_or(NOT m.seen) AS unseen FROM tek.matches m
      JOIN tek.records l ON l.id=m.load JOIN tek.records v ON v.id=m.vehicle WHERE l.state='current' AND v.state='current'
        AND l.expires_at>now() AND v.expires_at>now() AND NOT l.conflict AND NOT v.conflict GROUP BY m.load
      ) best`),
    tekQuery<{ avg:string|null }>(`SELECT avg((data->>'rate')::numeric) AS avg FROM tek.records
      WHERE kind='loads' AND confirmed_at IS NOT NULL AND NOT conflict AND ${localDay} BETWEEN $1 AND $2`,[from,to]),
  ]);
  const c=counts[0]!, f=facts[0]!;
  const actual: Record<keyof typeof kpis,number | null> = { customers:c.phase_customers,carriers:c.phase_carriers,verified:c.phase_verified,loads:c.load_day,active:c.phase_active,
    trips:f.trips,check:number(f.check ?? undefined),turnover:number(f.turnover ?? undefined),gross:number(f.gross ?? undefined),
    net:number(f.net ?? undefined),profitPerTrip:number(f.profit ?? undefined),margin:number(f.margin ?? undefined) };
  return { setup,period,actual,counts:c,observations,groups,timeline,sources,match:matchStats[0]!,avgMarkup:number(f.markup ?? undefined),avgRate:number(rateStats[0]?.avg ?? undefined) };
}

export async function market(from: string,to: string) {
  return tekQuery<{ origin: string; destination: string; body: string | null; count: number; samples: number; avg: string | null; min: string | null; max: string | null }>(
    `SELECT min(data->>'from') AS origin,min(data->>'to') AS destination,data->>'body' AS body,
     count(*)::int AS count,count(data->>'rate')::int AS samples,
     avg((data->>'rate')::numeric) AS avg,min((data->>'rate')::numeric) AS min,max((data->>'rate')::numeric) AS max
     FROM tek.records WHERE kind='loads' AND confirmed_at IS NOT NULL AND NOT conflict AND ${localDay} BETWEEN $1 AND $2 AND data ? 'from' AND data ? 'to'
     GROUP BY lower(data->>'from'),lower(data->>'to'),data->>'body' ORDER BY count(*) DESC,origin,destination LIMIT 100`,[from,to]);
}

export const auditLog = () => tekQuery<{ id:string; actor:string; action:string; detail:string; at:Date }>(
  "SELECT id,actor,action,detail,at FROM tek.events ORDER BY id DESC LIMIT 100");
