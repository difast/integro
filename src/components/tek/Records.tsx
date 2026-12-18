import Link from "next/link";
import { findId, tekFilters } from "@/lib/tek/filters";
import { bodies, fields, fleetClasses, industries, number, profileScore, rub, statusLabels, tekSections, tones, type Kind } from "@/lib/tek/model";
import { list, matches, record, type RecordRow } from "@/lib/tek/repository";
import { settings } from "@/lib/tek/report";
import { Calculator, Field, Hidden, TekForm, control, secondary } from "./Forms";

export const tekDateTime = (value: Date) => value.toLocaleString("ru-RU",{timeZone:"Europe/Moscow", dateStyle:"short",timeStyle:"short"});
export const panel = "crm-panel min-w-0 space-y-3 p-4 sm:p-5";
export const jump = "font-medium text-bronze-deep underline underline-offset-2";
export const heading = "text-xl font-semibold text-ink";

function Edit({ kind,row }: {kind:Kind;row?:RecordRow}) {
  return <TekForm command="save" label={row?"Сохранить карточку":"Добавить запись"}>
    <Hidden name="kind" value={kind} />
    {row && <><Hidden name="id" value={row.id} /><Hidden name="revision" value={row.revision} /></>}
    <Field label="Название"><input name="name" className={control} maxLength={200} required defaultValue={row?.name} /></Field>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {fields[kind].map(field=><Field label={field.label} key={field.key}>
        {field.options ? <select className={control} name={field.key} defaultValue={row?.data[field.key] ?? ""}>
          <option value="">Не указано</option>{Object.entries(field.options).map(([key,label])=><option value={key} key={key}>{label}</option>)}
        </select> : field.type==="long" ? <textarea name={field.key} className={control} maxLength={2000} rows={2} defaultValue={row?.data[field.key]} /> :
          <input name={field.key} className={control} maxLength={500} type={field.type==="url"?"url":field.type==="date"?"date":"text"}
            inputMode={field.type==="decimal"?"decimal":undefined} defaultValue={row?.data[field.key]}
            placeholder={field.key==="fleet"?"tilt20, reefer20, truck10, truck5, light":undefined} />}
      </Field>)}
    </div>
  </TekForm>;
}
function State({ row }: {row:RecordRow}) {
  return <span className={`inline-block rounded-full px-3 py-1 font-medium ${tones[row.state]}`}>{row.conflict?"Противоречие":statusLabels[row.state]}</span>;
}

export async function MatchList({ id, compact=false }: {id?:string;compact?:boolean}) {
  const items=await matches(id);
  return <section className={panel}>
    <h3 className={heading}>{id?"Подходящие перевозчики и машины":"Совпадения грузов и транспорта"}</h3>
    {items.length ? <ul className="divide-y divide-line">
      {items.slice(0,compact?8:50).map(item=><li className="flex flex-wrap items-center justify-between gap-2 py-2" key={item.load+item.vehicle}>
        <div className="min-w-0 break-words">
          {!id && <><Link className={jump} href={`/admin/tek/loads?id=${item.load}`}>{item.title}</Link>{" · "}</>}
          <Link className={jump} href={`/admin/tek/vehicles?id=${item.vehicle}`}>{item.transport}</Link>
          {item.carrier_id && <> · <Link className={jump} href={`/admin/tek/carriers?id=${item.carrier_id}`}>Карточка перевозчика</Link></>}
          <p className="text-muted">Рейтинг {item.score} из 100 · потенциальная валовая прибыль {rub(number(item.profit ?? undefined))}</p>
        </div>
        {!item.seen && <TekForm command="seen" label="Отметить просмотренным" compact><Hidden name="load" value={item.load} /><Hidden name="vehicle" value={item.vehicle} /></TekForm>}
      </li>)}
    </ul>:<p className="text-muted">Пока нет совпадений по подтверждённым грузам и транспорту.</p>}
  </section>;
}

export async function Records({kind,params,owner,verified=false}: {kind:Kind;params:URLSearchParams;owner:boolean;verified?:boolean}) {
  const filters=tekFilters(params,kind==="loads"||kind==="vehicles");
  const id=findId(params.get("id"));
  const add=params.get("new")==="1";
  const href=`/admin/tek/${verified?"verified":kind}`;
  const query = new URLSearchParams(params);
  for (const field of ["id","new","page"]) query.delete(field);
  const [rows,selected] = await Promise.all([list(kind,filters,verified),id?record(id,kind):null]);
  const classOptions=kind==="customers"?Object.fromEntries(Object.entries(industries).map(([key,[label]])=>[key,label])):
    kind==="carriers"?Object.fromEntries(Object.entries(fleetClasses).map(([key,[label]])=>[key,label])):bodies;
  const exportQuery=new URLSearchParams(query);
  exportQuery.set("kind",kind);
  if (verified) exportQuery.set("verified","1");
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className={heading}>{tekSections[verified?"verified":kind]}</h2>
      <div className="flex flex-wrap gap-2">
        {kind==="customers" && <Link className={secondary} href={`${href}?region=priority`}>Москва и область</Link>}
        {!verified && <Link className={secondary} href={`${href}?new=1`}>Добавить запись</Link>}
        {!verified && <Link className={secondary} href={`/admin/tek/settings?kind=${kind}#import`}>Импорт</Link>}
        {owner && <><a className={secondary} href={`/api/tek/export?${exportQuery}`}>CSV</a>
          <a className={secondary} href={`/api/tek/export?${exportQuery}&format=json`}>JSON</a></>}
      </div>
    </div>
    {add && !verified && <section className={panel}><h3 className={heading}>Новая карточка</h3><Edit kind={kind} /></section>}
    {id && !selected && <p className={panel}>Карточка не найдена.</p>}
    {selected && <>
      <section className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-2"><h3 className={heading}>{selected.row.name}</h3><State row={selected.row} /></div>
        <p className="break-words text-muted">ID {selected.row.id} · добавлено {tekDateTime(selected.row.created_at)} · обновлено {tekDateTime(selected.row.updated_at)}
          {selected.row.checked_at && ` · проверено ${tekDateTime(selected.row.checked_at)}`}</p>
        {selected.row.verified_at && <p className="font-medium">Ручная проверка перевозчика · {tekDateTime(selected.row.verified_at)}</p>}
        <dl className="grid gap-x-3 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
          {fields[kind].flatMap(field=>{
            const content = selected.row.data[field.key];
            return content?[<div className="min-w-0 border-t border-line pt-2" key={field.key}>
              <dt className="text-muted">{field.label}</dt>
              <dd className="break-words">{field.type==="url"?<a href={content} target="_blank" rel="noreferrer" className={jump}>Открыть</a>:
                field.key==="fleet" ? content.split(",").map(key=>fleetClasses[key as keyof typeof fleetClasses]?.[0] ?? key).join(", ") : field.options?.[content] ?? content}</dd>
            </div>]:[];
          })}
        </dl>
        <p className="text-muted">Заполнено {Object.keys(selected.row.data).length} из {fields[kind].length} полей.
          {kind==="customers" ? ` Оценка перспективности ${profileScore(kind,selected.row.data)} из 100.` :
            kind==="carriers" ? ` Внутренняя оценка надёжности ${Math.max(0,profileScore(kind,selected.row.data,Boolean(selected.row.verified_at)))} из 100.` : ""}</p>
        {selected.row.conflict && <p className="text-danger">Источники противоречат друг другу. Уточните данные и сохраните карточку перед подтверждением.</p>}
        <div className="flex flex-wrap gap-2">
          {[["confirm","Подтвердить актуальность"],["archive","В архив"],["favorite",selected.row.favorite?"Убрать из избранного":"В избранное"]].map(([command,label])=>
            <TekForm key={command} command={command!} label={label!} compact><Hidden name="id" value={selected.row.id} /><Hidden name="revision" value={selected.row.revision} /></TekForm>)}
        </div>
        {kind==="carriers" && owner && <details className="border-t border-line pt-2">
          <summary className="cursor-pointer font-medium">Ручная проверка перевозчика</summary>
          <div className="mt-3"><TekForm command="verify" label="Присвоить статус проверенного" compact>
            <Hidden name="id" value={selected.row.id} /><Hidden name="revision" value={selected.row.revision} />
            <label className="flex gap-2"><input type="checkbox" name="confirmed" required /> Я сверил документы и сведения о контрагенте.</label>
          </TekForm></div>
        </details>}
        <details className="border-t border-line pt-2"><summary className="cursor-pointer font-medium">Редактировать карточку</summary>
          <div className="mt-3"><Edit kind={kind} row={selected.row} /></div></details>
        {owner && <details className="border-t border-line pt-2"><summary className="cursor-pointer font-medium text-danger">Удаление записи</summary>
          <div className="mt-3"><TekForm command="delete" label="Удалить запись" compact>
            <Hidden name="id" value={selected.row.id} /><Hidden name="revision" value={selected.row.revision} />
            <label className="flex gap-2"><input type="checkbox" name="confirmed" required /> Подтверждаю удаление карточки и её истории.</label>
          </TekForm></div></details>}
      </section>
      {kind==="loads" && <>
        <MatchList id={selected.row.id} />
        <section className={panel}><h3 className={heading}>Экономика перевозки</h3><Calculator markup={(await settings()).markup} price={selected.row.data.rate} /></section>
      </>}
      <section className={panel}>
        <h3 className={heading}>Источники и история взаимодействия</h3>
        <ul className="list-inside list-disc">{selected.origins.map((item,index)=>{
          const label = item.source==="osm_moscow"?"© OpenStreetMap contributors":item.source==="manual"?"Ручной ввод":item.source;
          return <li key={index}>
            {item.url?<a className={jump} href={item.url} target="_blank" rel="noreferrer">{label}</a>:label} · {tekDateTime(item.seen_at)}
          </li>;
        })}</ul>
        {selected.history.map(item=><p className="break-words border-t border-line pt-2" key={item.id}>{tekDateTime(item.at)} · {item.actor} · {item.note}</p>)}
        <TekForm command="history" label="Добавить запись взаимодействия" compact>
          <Hidden name="id" value={selected.row.id} />
          <Field label="Комментарий"><textarea className={control} name="note" maxLength={1000} required /></Field>
        </TekForm>
      </section>
    </>}
    <form action={href} className={`${panel} grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-5`}>
      <Field label="Поиск"><input className={control} name="q" defaultValue={filters.q} placeholder="Название, ИНН или маршрут" /></Field>
      {(kind==="customers"||kind==="carriers") && <Field label="Регион"><input className={control} name="region" defaultValue={filters.region==="priority"?"Москва и область":filters.region} placeholder="Москва" /></Field>}
      <Field label={kind==="customers"?"Отрасль":kind==="carriers"?"Тип транспорта":"Кузов"}>
        <select className={control} name="classification" defaultValue={filters.classification}><option value="">Все</option>
          {Object.entries(classOptions).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select>
      </Field>
      {!verified && <Field label="Статус"><select name="state" className={control} defaultValue={filters.state}><option value="">Все</option>
        {Object.entries(statusLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></Field>}
      <Field label="Сортировка"><select name="sort" className={control} defaultValue={filters.sort}>
        <option value="">Сначала новые</option><option value="name">По названию</option>
        {(kind==="loads"||kind==="vehicles") && <option value="rate">По ставке</option>}
      </select></Field>
      <label className="flex items-center gap-2"><input type="checkbox" name="favorite" value="1" defaultChecked={filters.favorite} /> Избранное</label>
      <div className="flex gap-2"><button className={secondary}>Показать</button><Link className={secondary} href={href}>Сбросить</Link></div>
    </form>
    <section className={panel}>
      {rows.length?<ul className="divide-y divide-line">
        {rows.slice(0,25).map(row=>{
          const cardQuery=new URLSearchParams(query);
          cardQuery.set("id",row.id);
          const details=[row.data.region??row.data.city,row.data.inn&&`ИНН ${row.data.inn}`,
            row.data.from && [row.data.from,row.data.to].filter(Boolean).join(" → "),row.data.pickup??row.data.available,
            row.data.tons&&`${row.data.tons} т`,row.data.rate&&rub(number(row.data.rate))].filter(Boolean);
          return <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="min-w-0"><Link className={jump+" break-words"} href={`${href}?${cardQuery}`}>{row.favorite?"★ ":""}{row.name}</Link>
              <p className="break-words text-muted">{details.join(" · ")}</p></div>
            <State row={row} />
          </li>;
        })}
      </ul>:<p className="text-muted">Записей по выбранным условиям пока нет.</p>}
      {(filters.page>1||rows.length>25) && <nav className="flex gap-2" aria-label="Страницы реестра">
        {[[filters.page-1,"Назад"],[filters.page+1,"Дальше"]].filter(([p])=>Number(p)>0 && (Number(p)<filters.page || rows.length>25)).map(([page,label])=>
          <Link className={secondary} href={`${href}?${new URLSearchParams({...Object.fromEntries(query),page:String(page)})}`} key={page}>{label}</Link>)}
      </nav>}
    </section>
  </div>;
}
