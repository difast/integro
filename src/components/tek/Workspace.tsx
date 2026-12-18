import { randomUUID } from "node:crypto";
import Link from "next/link";
import { tekRole } from "@/lib/tek/access";
import { tekConnection, tekQuery } from "@/lib/tek/db";
import { findId } from "@/lib/tek/filters";
import { batches, getBatch } from "@/lib/tek/imports";
import { jobList, sourceList } from "@/lib/tek/jobs";
import { bodies, industries, fleetClasses, isKind, kinds, kpis, number, rub, tekSections, today } from "@/lib/tek/model";
import { auditLog, dashboard, filterPeriod, market, settings, trips } from "@/lib/tek/report";
import { adapterStatus, sourceInfo } from "@/lib/tek/sources";
import { Calculator, Field, Hidden, MappingForm, TekForm, control, secondary } from "./Forms";
import { MatchList, Records, heading, jump, panel, tekDateTime } from "./Records";

type Section = keyof typeof tekSections;
const statsValue = (value: number | null) => value===null?"—":value.toLocaleString("ru-RU",{ maximumFractionDigits:2 });
const rowLabel:Record<string,string>={ industry:"Отрасли заказчиков",region:"Регионы перевозчиков",capacity:"Грузоподъёмность свободных машин",fleet:"Проверенные перевозчики по основному классу" };
const jobStates:Record<string,string> = {queued:"В очереди",running:"Выполняется",done:"Обработан",error:"Ошибка",stopped:"Остановлен"};

function Period({from,to,phase}: {from:string;to:string;phase?:number}) {
  return <form className="flex flex-wrap items-end gap-3">
    <Field label="Начало периода"><input name="from" type="date" className={control} defaultValue={from} /></Field>
    <Field label="Конец периода"><input name="to" type="date" className={control} defaultValue={to} /></Field>
    {phase && <Field label="Месяц проекта для KPI"><select className={control} name="phase" defaultValue={phase}>{[1,2,3].map(item=><option key={item}>{item}</option>)}</select></Field>}
    <button className={secondary}>Показать</button>
  </form>;
}

async function Dashboard({params}: {params:URLSearchParams}) {
  const period=filterPeriod(params.get("from")??"",params.get("to")??"");
  const setup=await settings();
  const [year,month]=today().split("-").map(Number);
  const [startYear,startMonth]=setup.started.split("-").map(Number);
  const currentPhase=Math.min(3,Math.max(1,(year!-startYear!)*12+month!-startMonth!+1));
  const requested=Number(params.get("phase"));
  const phase=[1,2,3].includes(requested)?requested:currentPhase;
  const [data, candidates]=await Promise.all([dashboard(phase,period.from,period.to),
    tekQuery<{kind:"customers"|"carriers";total:number}>(`SELECT kind,count(*)::int AS total FROM tek.records r
      WHERE state='review' AND EXISTS(SELECT 1 FROM tek.origins o WHERE o.record_id=r.id AND o.source='osm_moscow') GROUP BY kind`)]);
  return <div className="space-y-4">
    <section className={panel}>
      <div className="flex flex-wrap items-start justify-between gap-3"><h2 className={heading}>Дашборд</h2><Period {...period} phase={phase} /></div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        {[
          ["Заказчики",data.counts.customers],["Новые заказчики за сутки",data.counts.day],["За 7 дней",data.counts.week],["За 30 дней",data.counts.month],
          ["Перевозчики",data.counts.carriers],["Проверенные",data.counts.verified],["Актуальные грузы",data.counts.loads],["Свободные машины",data.counts.vehicles],
          ["Грузы с совпадениями",data.match.count],["Новые совпадения",data.match.unread],["Средняя ставка по грузам",rub(data.avgRate)],
          ["Средняя фактическая наценка",data.avgMarkup===null?"—":`${statsValue(data.avgMarkup)} %`],
          ["Фактическая валовая маржа",data.actual.margin===null?"—":`${statsValue(data.actual.margin)} %`],
          ["Потенциальная валовая прибыль",rub(number(data.match.potential ?? undefined))],
        ].map(([label,value])=><div className="rounded-md bg-mist p-3" key={label}><dt className="text-muted">{label}</dt><dd className="font-semibold text-ink">{value}</dd></div>)}
      </dl>
      <p className="text-muted">В показатели базы входят подтверждённые актуальные записи. Потенциал суммируется по одному лучшему известному варианту на груз.</p>
      {candidates.length>0 && <div className="flex flex-wrap gap-3">
        {candidates.map(({kind,total})=><Link key={kind} href={`/admin/tek/${kind}?state=review`} className={jump}>
          {kind==="customers"?"Заказчики":"Перевозчики и логистика"} на проверке · {total}
        </Link>)}
        <a href="https://www.openstreetmap.org/copyright" className={jump} target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>
      </div>}
    </section>
    <section className={panel}>
      <h3 className={heading}>Выполнение KPI · месяц {phase}</h3>
      <p className="text-muted">Учёт перевозок с {data.period.from}, до {data.period.before} без включения. База учитывает записи, добавленные до конца выбранного месяца и подтверждённые на сегодня. Суточный показатель грузов берётся за текущий день по Москве.</p>
      <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {Object.entries(kpis).map(([id,[label,defaults]])=>{
          const target=data.setup.targets[id]?.[phase-1] ?? defaults[phase-1] ?? 0;
          const actual=data.actual[id as keyof typeof kpis];
          const percent=actual!==null && target>0 ? actual/target*100 : null;
          return <li className="rounded-md border border-line p-3" key={id}>
            <div className="flex min-w-0 flex-wrap justify-between gap-2"><strong>{label}</strong><span>{percent===null?"—":`${statsValue(percent)} %`}</span></div>
            <p className="text-muted">{statsValue(actual)} из {statsValue(target)}</p>
            {percent!==null && <progress className="h-2 w-full accent-dark" aria-label={label} max={100} value={Math.max(0,Math.min(100,percent))} />}
          </li>;
        })}
      </ul>
    </section>
    <MatchList compact />
    <div className="grid gap-4 lg:grid-cols-2">
      {Object.entries(rowLabel).map(([key,label])=>{
        const plan = key==="industry"?industries:key==="fleet"?fleetClasses:null;
        const actual=data.groups.filter(row=>row.kind===key);
        const items=plan?Object.entries(plan).map(([code,[name,target]])=>({name,target,total:actual.find(row=>row.label===code)?.total ?? 0})):
          actual.slice(0,15).map(row=>({name:row.label,target:null,total:row.total}));
        return <section className={panel} key={key}><h3 className={heading}>{label}</h3>
          {items.length ? <ul className="divide-y divide-line">{items.map(row=><li key={row.name} className="flex justify-between gap-2 py-2">
            <span>{row.name}</span><strong className="shrink-0">{row.total}{row.target!==null?` из ${row.target}`:""}</strong></li>)}</ul>:<p className="text-muted">Нет подтверждённых данных.</p>}
        </section>;
      })}
      <section className={panel}><h3 className={heading}>Динамика наполнения</h3>
        {data.timeline.length ? <ul className="divide-y divide-line">{data.timeline.map(row=><li key={row.period} className="py-2">
          <strong>{row.period}</strong><p className="text-muted">Заказчики {row.customers} · перевозчики {row.carriers} · грузы {row.loads}</p>
          <progress className="h-2 w-full accent-dark" aria-label={`Записи за ${row.period}`}
            max={Math.max(1,...data.timeline.map(item=>item.customers+item.carriers+item.loads))} value={row.customers+row.carriers+row.loads} /></li>)}</ul>:
          <p className="text-muted">За выбранный период подтверждённых записей нет.</p>}
      </section>
      <section className={panel}><h3 className={heading}>Эффективность источников</h3>
        {data.sources.length?<ul className="divide-y divide-line">{data.sources.map(row=><li className="py-2" key={row.source}><strong>{row.source}</strong>
          <p className="text-muted">Обработано {row.processed} · новых {row.inserted} · дублей {row.duplicates} · ошибок {row.errors}</p></li>)}</ul>:
          <p className="text-muted">За выбранный период адаптеры ещё не обработали источники.</p>}
      </section>
    </div>
    <MarketTable items={data.observations.slice(0,10)} />
  </div>;
}

function MarketTable({items}: {items:Awaited<ReturnType<typeof market>>}) {
  return <section className={panel}>
    <h3 className={heading}>Маршруты и ставки</h3>
    <p className="text-muted">Ставки из подтверждённых объявлений по дате их добавления в ТЭК. Пустые ставки исключены из расчёта.</p>
    {items.length ? <div className="overflow-auto"><table className="w-full min-w-[38rem] text-left">
      <thead><tr>{["Маршрут","Кузов","Объявления / со ставкой","Средняя","Диапазон"].map(label=><th scope="col" className="p-2" key={label}>{label}</th>)}</tr></thead>
      <tbody>{items.map(row=><tr className="border-t border-line" key={JSON.stringify([row.origin,row.destination,row.body])}>
        <th className="p-2 font-medium">{row.origin} → {row.destination}</th><td className="p-2">{bodies[row.body as keyof typeof bodies]??"—"}</td>
        <td className="p-2">{row.count} / {row.samples}</td><td className="p-2">{rub(number(row.avg ?? undefined))}</td>
        <td className="p-2">{row.min===null?"—":`${rub(number(row.min))} – ${rub(number(row.max ?? undefined))}`}</td>
      </tr>)}</tbody>
    </table></div>:<p className="text-muted">За выбранный период ставок и маршрутов пока нет.</p>}
  </section>;
}

function TripFields({ id,item }: {id:string;item?:Awaited<ReturnType<typeof trips>>[number]}) {
  return <>
    <Hidden name="id" value={id} />{item && <Hidden name="revision" value={item.revision} />}
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <Field label="Заказчик"><input name="customer" className={control} list="tek-trip-customers" defaultValue={item?.customer} required placeholder="Начните вводить или вставьте ID" /></Field>
      <Field label="Перевозчик"><input name="carrier" className={control} list="tek-trip-carriers" defaultValue={item?.carrier ?? ""} placeholder="Начните вводить или вставьте ID" /></Field>
      <Field label="Дата завершения"><input name="completed" className={control} type="date" max={today()} defaultValue={item?.completed_on ?? today()} required /></Field>
      <Field label="Выручка, ₽"><input name="revenue" className={control} inputMode="decimal" required defaultValue={item?.revenue} /></Field>
      <Field label="Себестоимость, ₽"><input name="cost" className={control} inputMode="decimal" required defaultValue={item?.carrier_cost} /></Field>
      <Field label="Прочие затраты и налоги, ₽"><input name="others" className={control} inputMode="decimal" defaultValue={item?.other_costs ?? ""} /></Field>
      <Field label="Примечание"><input name="note" className={control} maxLength={500} defaultValue={item?.note} /></Field>
    </div>
  </>;
}

async function Market({params,owner}: {params:URLSearchParams;owner:boolean}) {
  const period=filterPeriod(params.get("from")??"",params.get("to")??"");
  const [items,setup,completed,companies]=await Promise.all([market(period.from,period.to),settings(),trips(),
    tekQuery<{id:string;name:string;kind:string}>(`SELECT id,name,kind FROM (
      SELECT id,name,kind,row_number() OVER(PARTITION BY kind ORDER BY (state='current') DESC,created_at DESC) AS n
      FROM tek.records WHERE kind IN ('customers','carriers') AND state<>'archived'
    ) r WHERE n<=200 ORDER BY name`)]);
  return <div className="space-y-4">
    <section className={panel}><h2 className={heading}>Аналитика рынка</h2><Period {...period} /></section>
    <MarketTable items={items} />
    <section className={panel}><h3 className={heading}>Калькулятор перевозки</h3><Calculator markup={setup.markup} /></section>
    <section className={panel}>
      <h3 className={heading}>Выполненные перевозки</h3>
      <p className="text-muted">Этот журнал формирует фактическую выручку и прибыль ТЭК. Чистая прибыль рассчитывается, если по всем перевозкам периода внесены прочие затраты и налоги. Если их нет, укажите 0.</p>
      <datalist id="tek-trip-customers">{companies.filter(item=>item.kind==="customers").map(item=><option value={item.id} label={item.name} key={item.id} />)}</datalist>
      <datalist id="tek-trip-carriers">{companies.filter(item=>item.kind==="carriers").map(item=><option value={item.id} label={item.name} key={item.id} />)}</datalist>
      <details><summary className="cursor-pointer font-medium">Внести выполненную перевозку</summary>
        <div className="mt-3"><TekForm command="trip" label="Сохранить перевозку"><TripFields id={randomUUID()} /></TekForm></div></details>
      {completed.map(item=><details key={item.id} className="border-t border-line pt-2">
        <summary className="cursor-pointer font-medium">{item.completed_on} · {item.client_name} · {rub(Number(item.revenue))} · валовая прибыль {rub(Number(item.revenue)-Number(item.carrier_cost))}</summary>
        <div className="mt-3 space-y-3"><TekForm command="trip" label="Обновить перевозку"><TripFields id={item.id} item={item} /></TekForm>
          {owner && <TekForm command="removeTrip" label="Удалить перевозку" compact><Hidden name="id" value={item.id} /><Hidden name="revision" value={item.revision} />
            <label className="flex gap-2"><input type="checkbox" name="confirmed" required /> Подтверждаю удаление перевозки.</label></TekForm>}
        </div>
      </details>)}
    </section>
  </div>;
}

function JobTable({jobs}: {jobs:Awaited<ReturnType<typeof jobList>>}) {
  return <section className={panel}>
    <h3 className={heading}>Журнал запусков</h3>
    {jobs.length?<ul className="divide-y divide-line">{jobs.map(job=><li className="py-2" key={job.id}>
      <strong>{job.label} · {jobStates[job.state]??job.state}</strong>
      <p className="text-muted">{tekDateTime(job.started_at??job.available_at)} · попыток {job.attempts} · обработано {job.processed}
        {" · "}новых {job.inserted} · дублей {job.duplicates} · ошибок {job.errors}
        {job.started_at && job.finished_at && ` · ${Math.max(0,Math.round((job.finished_at.getTime()-job.started_at.getTime())/1000))} с`}</p>
      {job.message && <p className="text-danger">{job.message}</p>}
    </li>)}</ul>:<p className="text-muted">Источники ещё не запускались.</p>}
  </section>;
}
async function Parsers({params,owner}: {params:URLSearchParams;owner:boolean}) {
  const [sources,jobs]=await Promise.all([sourceList(),jobList(findId(params.get("source")))]);
  const [lastRuns,activeJobs]=await Promise.all([
    tekQuery<{source_id:string;at:Date}>(`SELECT source_id,max(started_at) AS at FROM tek.jobs WHERE started_at IS NOT NULL GROUP BY source_id`),
    tekQuery<{source_id:string;state:string;available_at:Date}>("SELECT source_id,state,available_at FROM tek.jobs WHERE state IN ('queued','running')"),
  ]);
  const current= new Map(activeJobs.map(job=>[job.source_id,job]));
  return <div className="space-y-4">
    <section className={panel}>
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className={heading}>Управление парсерами</h2>
        <Link className={secondary} href="/admin/tek/settings#import">Импортировать данные</Link></div>
      <p className="text-muted">Сервер проверяет очередь ТЭК каждую минуту. Новые источники автоматически запускаются после подключения. Приостановленные источники можно включить вручную.</p>
      {owner && <details>
        <summary className="cursor-pointer font-medium">Добавить источник</summary>
        <div className="mt-3"><TekForm command="sourceConfig" label="Добавить ленту">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Название"><input name="label" className={control} maxLength={100} required /></Field>
            <Field label="Код ленты"><input name="code" className={control} maxLength={41} placeholder="partners_feed" required /></Field>
            <Field label="Интервал, минут"><input name="minutes" className={control} type="number" min={60} max={43200} defaultValue={1440} required /></Field>
          </div>
          <p className="text-muted">Задайте разрешённый URL для этого кода в серверной переменной TEK_FEEDS_JSON.</p>
        </TekForm></div>
      </details>}
    </section>
    {sources.map(source=>{
      const info=sourceInfo[source.code];
      const last=lastRuns.find(row=>row.source_id===source.id)?.at;
      const active=current.get(source.id);
      return <article className={panel} key={source.id}>
        <h3 className={heading}>{source.label}</h3>
        <p>{adapterStatus(source)} · {source.adapter==="snapshot"?"Стартовая загрузка":source.adapter==="import"?"По запросу":source.enabled?"Расписание включено":"Расписание выключено"}
          {active && ` · ${jobStates[active.state]}`}
          {active?.state==="queued" && ` с ${tekDateTime(active.available_at)}`}</p>
        <p className="text-muted">{info?.access ?? "Подключение с разрешения поставщика данных."}</p>
        {info?.docs && <a className={jump} href={info.docs} target="_blank" rel="noreferrer">Документация источника</a>}
        {source.adapter==="snapshot" && <>
          <Link className={jump} href={`/admin/tek/parsers?source=${source.id}#jobs`}>Просмотреть журнал загрузки</Link>
          {owner && !source.enabled && source.failures>0 && <TekForm command="sourceControl" label="Возобновить загрузку" compact>
            <Hidden name="id" value={source.id} /><Hidden name="operation" value="start" />
          </TekForm>}
        </>}
        {source.adapter!=="import" && source.adapter!=="snapshot" && <>
          <p className="text-muted">Интервал {source.interval_minutes} мин · последняя попытка {last?tekDateTime(last):"—"} · следующая по расписанию {source.enabled?tekDateTime(source.next_run):"—"} · последовательных ошибок {source.failures}</p>
          {owner && <div className="flex flex-wrap gap-2">
            {[["run","Запустить"],["stop","Остановить"],["pause","Приостановить"],["retry","Запустить повторно"],["start","Включить расписание"]].map(([operation,label])=>
              <TekForm key={operation} command="sourceControl" label={label!} compact><Hidden name="id" value={source.id} /><Hidden name="operation" value={operation!} /></TekForm>)}
            <TekForm command="sourceProbe" label="Проверить подключение" compact><Hidden name="id" value={source.id} /></TekForm>
          </div>}
          <Link className={jump} href={`/admin/tek/parsers?source=${source.id}#jobs`}>Просмотреть журнал</Link>
          {owner && <details className="border-t border-line pt-2"><summary className="cursor-pointer font-medium">Настроить</summary>
            <div className="mt-3"><TekForm command="sourceConfig" label="Сохранить настройки">
              <Hidden name="id" value={source.id} /><Hidden name="code" value={source.code} />
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Название"><input name="label" className={control} maxLength={100} defaultValue={source.label} required /></Field>
                <Field label="Интервал, минут"><input name="minutes" className={control} type="number" min={info?.minimum??60} max={43200} defaultValue={source.interval_minutes} required /></Field>
              </div>
              {source.adapter==="telegram" && <Field label="Разрешённые публичные каналы, один на строку">
                <textarea name="channels" className={control} rows={4} defaultValue={source.channels.map(channel=>`https://t.me/${channel}`).join("\n")} />
              </Field>}
            </TekForm></div>
          </details>}
        </>}
      </article>;
    })}
    <div id="jobs" className="scroll-mt-16"><JobTable jobs={jobs} /></div>
  </div>;
}

async function Settings({params,owner,actor}: {params:URLSearchParams;owner:boolean;actor:string}) {
  const id=findId(params.get("batch"));
  const [setup,history,batch]=await Promise.all([settings(),batches(),id?getBatch(id,actor):null]);
  const selected=params.get("kind");
  return <div className="space-y-4">
    <section id="import" className={panel+" scroll-mt-16"}>
      <h2 className={heading}>Импорт</h2>
      <p className="text-muted">CSV, XLSX или JSON · до 800 КБ и 1000 строк. Используйте корпоративные контакты и разрешённые источники. Сведения без подтверждения поступают на проверку.</p>
      <TekForm command="upload" label="К сопоставлению колонок">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Реестр"><select name="kind" className={control} defaultValue={isKind(selected)?selected:"customers"}>{kinds.map(kind=><option value={kind} key={kind}>{tekSections[kind]}</option>)}</select></Field>
          <Field label="Источник данных"><input name="source" className={control} maxLength={100} required /></Field>
          <Field label="Файл"><input name="file" className={control} type="file" accept=".csv,.xlsx,.json" required /></Field>
        </div>
      </TekForm>
    </section>
    {batch?.payload && <section className={panel}>
      <h3 className={heading}>Сопоставление колонок · {batch.payload.rows.length} записей</h3>
      <MappingForm key={batch.id} id={batch.id} kind={batch.kind} headers={batch.payload.headers} rows={batch.payload.rows.slice(0,5)} />
    </section>}
    <section className={panel}>
      <h3 className={heading}>Журнал импортов</h3>
      {history.length?<ul className="divide-y divide-line">{history.map(item=><li className="flex flex-wrap items-start justify-between gap-3 py-3" key={item.id}>
        <div><strong>{tekSections[item.kind]} · {item.source}</strong><p className="text-muted">
          {tekDateTime(item.created_at)} · {item.state==="preview"?"Предпросмотр":item.state==="applied"?"Импорт завершён":"Отменён"}
          {item.state!=="preview" && ` · новых ${item.summary.inserted ?? 0} · дублей ${item.summary.duplicates ?? 0} · ошибок ${item.summary.errors ?? 0}`}
          {item.state==="undone" && ` · удалено ${item.summary.undone ?? 0} · сохранено ${item.summary.retained ?? 0}`}</p></div>
        {item.state==="preview" && item.actor===actor && <Link className={jump} href={`/admin/tek/settings?batch=${item.id}`}>К сопоставлению</Link>}
        {item.state==="applied" && (owner||item.actor===actor) && <details><summary className="cursor-pointer font-medium">Отмена импорта</summary>
          <TekForm command="undo" label="Отменить импорт" compact><Hidden name="id" value={item.id} />
            <label className="flex gap-2"><input type="checkbox" name="confirmed" required /> Удалить добавленные и ещё не изменённые записи.</label>
          </TekForm>
        </details>}
      </li>)}</ul>:<p className="text-muted">Импортов пока нет.</p>}
    </section>
    <section className={panel}>
      <h3 className={heading}>Интеграции и доступ</h3>
      <p className="text-muted">API-ключи хранятся в серверных переменных окружения. ТЭК использует собственную схему PostgreSQL и очередь фоновых задач.</p>
      <Link className={jump} href="/admin/tek/parsers">Перейти к источникам и расписанию</Link>
    </section>
    {owner && <section className={panel}>
      <h3 className={heading}>Целевые показатели</h3>
      <TekForm command="settings" label="Сохранить цели">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Дата начала проекта"><input name="started" type="date" className={control} defaultValue={setup.started} required /></Field>
          <Field label="Наценка по умолчанию, %"><input name="markup" inputMode="decimal" className={control} defaultValue={setup.markup} required /></Field>
        </div>
        <div className="grid gap-3 lg:grid-cols-2">{Object.entries(kpis).map(([key,[label,targets]])=><fieldset className="rounded-md border border-line p-3" key={key}>
          <legend className="px-1 font-medium">{label}</legend>
          <div className="grid grid-cols-3 gap-2">{[1,2,3].map(phase=><Field key={phase} label={`Месяц ${phase}`}>
            <input className={control} name={`${key}_${phase}`} inputMode="decimal" required defaultValue={setup.targets[key]?.[phase-1]??targets[phase-1]} />
          </Field>)}</div>
        </fieldset>)}</div>
      </TekForm>
    </section>}
  </div>;
}

export async function TekPage(section: Section, raw: Record<string,string|string[]|undefined>) {
  const role=await tekRole();
  if (!role || !tekConnection()) return null;
  const params=new URLSearchParams(Object.entries(raw).flatMap(([key,value])=>typeof value==="string"?[[key,value]]:[]));
  try {
    if (section==="dashboard") return await Dashboard({params});
    if (section==="market") return await Market({params,owner:role.owner});
    if (section==="parsers") return await Parsers({params,owner:role.owner});
    if (section==="settings") return await Settings({params,owner:role.owner,actor:role.account});
    if (section==="events") {
      const events=await auditLog();
      return <section className={panel}><h2 className={heading}>Журнал событий</h2>
        {events.length?<ul className="divide-y divide-line">{events.map(item=><li key={item.id} className="py-2">
          <strong>{item.action}</strong><p className="break-words text-muted">{tekDateTime(item.at)} · {item.actor}{item.detail&&` · ${item.detail}`}</p>
        </li>)}</ul>:<p className="text-muted">Действий в проекте пока нет.</p>}
      </section>;
    }
    return await Records({kind:section==="verified"?"carriers":section,params,owner:role.owner,verified:section==="verified"});
  } catch {
    console.error("[tek] workspace query failed", section);
    return <p role="alert" className={panel}>Раздел ТЭК временно недоступен. Проверьте отдельную базу проекта и её настройки.</p>;
  }
}
