"use client";

import { useActionState, useState, type ReactNode } from "react";
import { tekAction, type FormState } from "@/app/admin/tek/actions";
import { buttonClass } from "@/components/ui/Button";
import { importFields, suggestMapping, type Grid } from "@/lib/tek/files";
import { economics, rub, type Kind } from "@/lib/tek/model";

export const control = "mt-1 block min-h-11 w-full min-w-0 rounded-[var(--radius-control)] border border-line-strong bg-white px-3 py-2 text-base text-ink";
export const secondary = "inline-flex min-h-10 items-center justify-center rounded-[var(--radius-control)] border border-line-strong bg-white px-3 py-2 font-medium text-ink hover:border-dark";

export function Field({ label, children }: {label:string;children:ReactNode}) {
  return <label className="block min-w-0 font-medium text-ink">{label}{children}</label>;
}
export function Hidden({ name,value }: {name:string;value:string|number}) {
  return <input type="hidden" name={name} value={value} />;
}
function Feedback({state}:{state:FormState}) {
  return state.error ? <p className="text-danger" role="alert">{state.error}</p> :
    state.message ? <p className="text-success" role="status">{state.message}</p> : null;
}
export function TekForm({ command, label, children, compact=false }: { command:string;label:string;children?:ReactNode;compact?:boolean }) {
  const [state,action,pending] = useActionState(tekAction.bind(null,command),{});
  return <form action={action} className={compact?"min-w-0 space-y-2":"space-y-4"}>
    <fieldset disabled={pending} className="min-w-0 space-y-3">
      {children}
      <button type="submit" className={compact?secondary:buttonClass("primary")}>{pending?"Выполняется…":label}</button>
    </fieldset>
    <Feedback state={state} />
  </form>;
}

export function MappingForm({ id,kind,headers,rows }: {id:string;kind:Kind;headers:Grid["headers"];rows:Grid["rows"]}) {
  const [mapping,setMapping]=useState(()=>suggestMapping(kind,headers));
  const [state,action,previewing]=useActionState(tekAction.bind(null,"preview"),{});
  const [importState,apply,importing]=useActionState(tekAction.bind(null,"import"),{});
  const pending=previewing||importing;
  return <div className="space-y-4">
    <form action={action} className="space-y-4">
      <Hidden name="id" value={id} /><Hidden name="kind" value={kind} />
      <fieldset disabled={pending} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {importFields(kind).map(({key,label})=><Field key={key} label={label}>
          <select name={`map_${key}`} className={control} required={key==="name"} value={mapping[key] ?? -1}
            onChange={event=>setMapping({...mapping,[key]:Number(event.target.value)})}>
            <option value={key==="name"?"":"-1"}>{key==="name"?"Выберите колонку":"Пропустить"}</option>
            {headers.map((header,index)=><option key={index} value={index}>{index+1}. {header || "Без заголовка"}</option>)}
          </select>
        </Field>)}
      </fieldset>
      <button type="submit" className={secondary} disabled={pending}>Проверить сопоставление</button>
      <Feedback state={state} />
    </form>
    {state.sample ? <ul className="divide-y divide-line rounded-md border border-line px-3">
      {state.sample.map((row,index)=><li className="py-2" key={index}>
        <strong>{row.name || "Без названия"}</strong> · {row.status}
        <p className="break-words text-muted">{Object.entries(row.data).slice(0,6).map(([key,bits])=>
          `${importFields(kind).find(field=>field.key===key)?.label ?? key} — ${bits}`).join(" · ")}</p>
      </li>)}
    </ul> : <details>
      <summary className="cursor-pointer font-medium">Первые строки файла</summary>
      <div className="mt-2 overflow-x-auto"><table className="w-full text-left">
        <thead><tr>{headers.map((header,index)=><th key={index} className="p-2">{header}</th>)}</tr></thead>
        <tbody>{rows.map((row,index)=><tr className="border-t border-line" key={index}>{row.map((cell,i)=><td key={i} className="max-w-52 truncate p-2">{cell}</td>)}</tr>)}</tbody>
      </table></div>
    </details>}
    <form action={apply} className="space-y-2">
      <Hidden name="id" value={id} /><Hidden name="kind" value={kind} />
      {Object.entries(mapping).map(([key,value])=><Hidden key={key} name={`map_${key}`} value={value} />)}
      <button type="submit" className={buttonClass()} disabled={pending || (mapping.name ?? -1)<0}>
        {importing?"Импортируем…":"Импортировать"}
      </button>
      <Feedback state={importState} />
    </form>
  </div>;
}

export function Calculator({ markup, price="", cost="" }: {markup:string;price?:string;cost?:string}) {
  const [data,setData] = useState({ cost,markup,price,advance:"",clientDelay:"",carrierDelay:"" });
  const parse = (value: string) => /^-?\d+(?:[,.]\d+)?$/.test(value.trim()) ? Number(value.replace(",",".")) : null;
  const base=parse(data.cost), extra=parse(data.markup), manual=parse(data.price);
  const client=parse(data.clientDelay), carrier=parse(data.carrierDelay), advance=parse(data.advance);
  const charge = manual ?? (base !== null && extra !== null ? Math.round(base*(100+extra))/100 : null);
  const valid = base!==null && base>=0 && charge!==null && charge>=0;
  const outcome=valid ? economics(base,charge,advance ?? 0,client ?? 0,carrier ?? 0) : null;
  const hasTerms=Boolean(outcome && client!==null && carrier!==null && advance!==null && client>=0 && carrier>=0 && advance>=0);
  const labels = { cost:"Стоимость перевозчика, ₽", markup:"Наценка, %", price:"Цена заказчику, ₽", advance:"Предоплата, ₽",
    clientDelay:"Отсрочка заказчика, дней", carrierDelay:"Отсрочка перевозчику, дней" };
  const pct=(value:number|null|undefined)=>value===null||value===undefined?"—":`${value.toLocaleString("ru-RU",{maximumFractionDigits:2})} %`;
  return <div className="space-y-3">
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {(Object.keys(data) as (keyof typeof data)[]).map(key=><Field label={labels[key]} key={key}>
        <input className={control} inputMode="decimal" value={data[key]} placeholder={key==="price"?"По наценке":undefined}
          onChange={event=>setData({...data,[key]:event.target.value})} />
      </Field>)}
    </div>
    <dl className="grid grid-cols-2 gap-3 rounded-md bg-mist p-3 lg:grid-cols-5">
      {[
        ["Цена заказчику",rub(valid?charge:null)], ["Валовая прибыль",rub(outcome?.profit ?? null)],
        ["Наценка",pct(outcome?.markup)], ["Валовая маржа",pct(outcome?.margin)],
        ["Оборотный капитал",rub(hasTerms?outcome!.capital:null)],
      ].map(([label,value])=><div key={label}><dt className="text-muted">{label}</dt><dd className="font-semibold">{value}</dd></div>)}
    </dl>
    {outcome?.loss && <p className="font-semibold text-danger">Потенциально убыточная перевозка</p>}
    {hasTerms && outcome?.gap && <p className="font-semibold text-danger">Риск кассового разрыва · перевозчик получает деньги раньше клиента</p>}
    {!hasTerms && <p className="text-muted">Для расчёта оборотного капитала укажите предоплату и обе отсрочки. При отсутствии предоплаты введите 0.</p>}
  </div>;
}
