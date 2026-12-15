"use client";

import { cloneElement, useActionState, useId, useRef, useState, type FormEvent, type ReactElement } from "react";
import { useRouter } from "next/navigation";
import { addTaxEventAction, reimportTaxAction, saveTaxEventAction, saveTaxSettingsAction } from "@/app/admin/nalogi/actions";
import type { ActionState } from "@/app/admin/actions";
import { ActionMessage } from "@/components/admin/RequestEditor";
import { buttonClass } from "@/components/ui/Button";
import { defaultFormulas, formulaDescription, formulaName, formulaNames, formulaVariableLabels, inputFields, rateFields, type FormulaName, type TaxInputs, type TaxSettings } from "@/lib/tax-calendar/calculation";
import { documentKinds, kinds, taxPeriodLabel, type TaxDocumentKind } from "@/lib/tax-calendar/model";
import type { TaxEvent } from "@/lib/tax-calendar/repository";
import { control } from "./styles";

const idle: ActionState = { status: "idle" };
const grid = "grid gap-3 sm:grid-cols-2";
const inputGroups: Record<FormulaName, (keyof typeof inputFields)[]> = {
  usn_due: ["income","deductions","advances"], insurance_total: [], ndfl_withheld: ["withheld"],
  injury: ["injury_base"], vat_installment: ["vat_installment"], manual: ["confirmed_amount"],
};

function Field({ label, children }: { label: string; children: ReactElement<{ id?: string }> }) {
  const id = useId();
  return (
    <div className="min-w-0 text-sm font-medium text-ink">
      <label htmlFor={id}>{label}</label>
      {cloneElement(children, { id })}
    </div>
  );
}

function Submit({ label, pending }: { label: string; pending: boolean }) {
  return <button type="submit" className={buttonClass("primary")} disabled={pending}>{pending ? "Сохраняем…" : label}</button>;
}

export function ReimportTaxForm() {
  const [state, action, pending] = useActionState(reimportTaxAction, idle);
  return <form action={action} className="space-y-2"><Submit label="Обновить календарь" pending={pending} /><ActionMessage state={state} /></form>;
}

export function AddTaxEventForm({ year }: { year: string }) {
  const [state, action, pending] = useActionState(addTaxEventAction, idle);
  const periods = [year, ...Array.from({ length: 4 }, (_, i) => `${year}-Q${i + 1}`),
    ...Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`)];
  return (
    <form action={action} className="mt-3 space-y-3">
      <div className={grid}>
        <Field label="Название"><input name="title" className={control} required maxLength={160} /></Field>
        <Field label="Ведомство"><input name="agency" className={control} required placeholder="ФНС, СФР или Росстат" maxLength={40} /></Field>
        <Field label="Период"><select name="period" className={control} defaultValue={year}>
          {periods.map(period => <option key={period} value={period}>{taxPeriodLabel(period)}</option>)}
        </select></Field>
        <Field label="Срок"><input name="due" type="date" className={control} required /></Field>
        <Field label="Тип"><select name="kind" className={control}>{Object.entries(kinds).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></Field>
      </div>
      <Submit label="Добавить обязательство" pending={pending} /><ActionMessage state={state} />
    </form>
  );
}

function InsuranceInputs({ people }: { people: TaxInputs["people"] }) {
  const [rows, setRows] = useState(() => (people?.length ? people : [null]).map((person, id) => ({ person, id })));
  const nextId = useRef(rows.length);
  return (
    <div className="mt-3 space-y-3">
      <p className="text-sm text-muted">Укажите базы по каждому застрахованному. Поле с днями полномочий заполняется для директора.</p>
      {rows.map(({ person, id }, index) => <fieldset key={id} className="rounded-md border border-line p-3">
        <legend className="px-1 text-xs font-medium text-muted">Застрахованный {index + 1}</legend>
        <div className="grid gap-2 md:grid-cols-3">
          <Field label="База до начала месяца, ₽"><input name="personYtd" className={control} inputMode="decimal" defaultValue={person?.ytd ?? ""} /></Field>
          <Field label="База за месяц, ₽"><input name="personBase" className={control} inputMode="decimal" defaultValue={person?.base ?? ""} /></Field>
          <Field label="Дни полномочий директора"><input name="personDays" type="number" min={0} max={31} className={control} defaultValue={person?.directorDays ?? ""} /></Field>
        </div>
        {rows.length > 1 && <button type="button" className="mt-2 text-sm text-bronze-deep underline" onClick={() => setRows(rows.filter(row => row.id !== id))}>Убрать строку</button>}
      </fieldset>)}
      {rows.length < 100 && <button type="button" className={buttonClass("outline")} onClick={() => {
        const id = nextId.current++;
        setRows(current => [...current, { person: null, id }]);
      }}>Добавить застрахованного</button>}
    </div>
  );
}

export function EditTaxEventForm({ event, customFormula, description }: { event: TaxEvent; customFormula: boolean; description?: string }) {
  const [state, action, pending] = useActionState(saveTaxEventAction.bind(null, event.id, event.revision), idle);
  const name = formulaName(event.formula);
  const fields = customFormula ? Object.keys(inputFields) as (keyof typeof inputFields)[] : name ? inputGroups[name] : [];
  return (
    <form action={action} className="mt-3 space-y-4">
      <div className={grid}>
        <Field label="Применимость"><select name="applicability" className={control} defaultValue={event.applicability}>
          <option value="unknown">Требует проверки</option><option value="applies">Применимо</option><option value="excluded">Не применимо</option>
        </select></Field>
        <Field label="Исполнение"><select name="execution" className={control} defaultValue={event.execution}>
          <option value="unknown">Требует проверки</option><option value="open">В работе / не исполнено</option>
          {event.kind === "payment" ? <option value="paid">Оплачено</option> : <option value="filed">Сдано</option>}
        </select></Field>
        <Field label="Уточнённый срок"><input name="due" type="date" className={control} defaultValue={event.due_override ?? ""} /></Field>
        <Field label="Источник проверки срока"><input name="deadlineSource" className={control} maxLength={500} defaultValue={event.deadline_source ?? ""} placeholder="Норма, календарь или разъяснение ведомства" /></Field>
        <Field label="Дата сверки"><input name="checked" type="date" className={control} defaultValue={event.checked_on ?? ""} /></Field>
        <Field label={event.kind === "payment" ? "Дата фактической оплаты" : "Дата сдачи"}><input name="executed" type="date" className={control} defaultValue={event.executed_on ?? ""} /></Field>
      </div>
      <Field label="Основание сверки исполнения или неприменимости"><textarea name="evidence" className={control} rows={2} maxLength={700} defaultValue={event.execution_evidence ?? ""} placeholder="Например, квитанция, выписка ЕНС или реквизиты сверки с СФР" /></Field>
      {event.kind !== "report" && <div className={grid}>
        <Field label="План вручную, ₽"><input name="plan" inputMode="decimal" className={control} defaultValue={event.plan_amount ?? ""} /></Field>
        {event.kind === "payment" && <>
          <Field label="Фактически уплачено, ₽"><input name="actual" inputMode="decimal" className={control} defaultValue={event.actual_amount ?? ""} /></Field>
          <Field label="Подтверждённый остаток, ₽"><input name="debt" inputMode="decimal" className={control} defaultValue={event.debt_amount ?? ""} /></Field>
        </>}
      </div>}
      {name && <details className="rounded-[var(--radius-control)] border border-line p-3" open={event.kind !== "report"}>
        <summary className="cursor-pointer text-sm font-medium text-ink">Данные для расчёта</summary>
        {description && <p className="mt-2 text-sm text-ink">{description}</p>}
        <p className="mt-2 text-xs text-muted">Оставьте неизвестные значения пустыми. Введите 0, если значение проверено и равно нулю.</p>
        {fields.length > 0 && <div className={`mt-2 ${grid}`}>{fields.map(key => <Field label={inputFields[key]} key={key}>
          <input name={key} inputMode="decimal" className={control} defaultValue={event.inputs[key] ?? ""} />
        </Field>)}</div>}
        {name === "insurance_total" && <InsuranceInputs people={event.inputs.people} />}
      </details>}
      <Submit label="Сохранить обязательство" pending={pending} /><ActionMessage state={state} />
    </form>
  );
}

export function TaxSettingsForm({ year, settings }: { year: string; settings: TaxSettings }) {
  const [state, action, pending] = useActionState(saveTaxSettingsAction.bind(null, year, settings.revision), idle);
  return (
    <form action={action} className="mt-3 space-y-3">
      <p className="text-sm text-muted">Ставки и тарифы вводятся в процентах. Для льготного тарифа или особого режима проверьте формулу расчёта.</p>
      <div className={grid}>
        {Object.entries(rateFields).map(([name, [label, max]]) => {
          const value = settings.rates[name as keyof typeof rateFields];
          return <Field label={max === 1 ? `${label}, %` : label} key={name}>
            <input name={name} inputMode="decimal" className={control} defaultValue={value == null ? "" : max === 1 ? Number((value * 100).toFixed(4)) : value} />
          </Field>;
        })}
      </div>
      <details className="rounded-md border border-line p-3">
        <summary className="cursor-pointer font-medium text-ink">Редактировать формулы</summary>
        <div className="mt-3 space-y-3">
          {(Object.keys(defaultFormulas) as FormulaName[]).map(key => <div key={key}>
            <Field label={formulaNames[key]}>
              <input name={key} className={`${control} font-mono`} maxLength={350} defaultValue={settings.formulas[key] ?? defaultFormulas[key]} />
            </Field>
            <p className="mt-1 text-xs text-muted">{formulaDescription[key]}</p>
          </div>)}
          <details>
            <summary className="cursor-pointer text-sm font-medium">Обозначения и операции</summary>
            <p className="my-2 text-xs text-muted">Допустимы +, -, *, /, скобки, min и max. В формулах ставки используются в долях.</p>
            <dl className="grid gap-1 text-xs sm:grid-cols-2">
              {Object.entries(formulaVariableLabels).map(([key, label]) => <div key={key}>
                <dt className="font-medium text-ink">{label}</dt>
                <dd className="break-words font-mono text-muted">{key}</dd>
              </div>)}
            </dl>
          </details>
        </div>
      </details>
      <Field label="Основание проверки ставок и формул"><textarea name="basis" className={control} rows={2} maxLength={700} defaultValue={settings.basis ?? ""} placeholder="Укажите применимый режим, ссылки на нормы или данные бухгалтера" /></Field>
      <Submit label="Сохранить настройки" pending={pending} /><ActionMessage state={state} />
    </form>
  );
}

export function UploadTaxDocument({ eventId }: { eventId: string }) {
  const router = useRouter();
  const [state, setState] = useState<ActionState>(idle);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const file = data.get("file");
    if (!(file instanceof File) || !file.size || file.size > 5 * 1024 * 1024) {
      setState({ status: "error", message: "Выберите файл до 5 МБ." });
      return;
    }
    setPending(true);
    try {
      const response = await fetch(`/api/admin/tax-documents/${encodeURIComponent(eventId)}`, {
        method: "POST", body: file, headers: { "X-Document-Name": encodeURIComponent(file.name), "X-Document-Kind": String(data.get("kind")) },
      });
      const result = await response.json();
      setState({ status: response.ok ? "success" : "error", message: result.message });
      if (response.ok) { form.reset(); router.refresh(); }
    } catch {
      setState({ status: "error", message: "Документ не загрузился. Попробуйте ещё раз." });
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="space-y-3" onSubmit={submit}>
      <div className={grid}>
        <Field label="Тип файла"><select name="kind" className={control}>{Object.entries(documentKinds).map(([key,label]) => <option value={key as TaxDocumentKind} key={key}>{label}</option>)}</select></Field>
        <Field label="Файл PDF, XML или ZIP до 5 МБ"><input className={control} name="file" type="file" accept=".pdf,.xml,.zip" required /></Field>
      </div>
      <Submit label="Прикрепить файл" pending={pending} /><ActionMessage state={state} />
    </form>
  );
}
