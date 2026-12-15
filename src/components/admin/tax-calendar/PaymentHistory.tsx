"use client";

import { useState } from "react";
import { periodLabel, periodShortLabel } from "@/lib/sales-plan/period";
import { rubles, taxPaymentTotal, type TaxPaymentMonth } from "@/lib/tax-calendar/model";

const series = [
  { id: "taxes", color: "bg-dark", title: "Налоги" },
  { id: "insurance", color: "bg-bronze-deep", title: "Страховые взносы" },
  { id: "other", color: "bg-slate-400", title: "Прочие платежи" },
] as const;
const compact = new Intl.NumberFormat("ru-RU", { notation: "compact", maximumFractionDigits: 1 });

export function PaymentHistory({ months, month }: { months: TaxPaymentMonth[]; month: string }) {
  const [active, setActive] = useState(month);
  const selected = months.find(item => item.period === active) ?? months[0]!;
  const peak = Math.max(...months.map(item => taxPaymentTotal(item) ?? 0));
  const step = 10 ** Math.floor(Math.log10(peak || 1));
  const scale = Math.ceil(peak / step) * step || 1;
  const amount = (value: number | null) => value === null ? "Нет данных" : rubles(value);

  return (
    <section className="crm-panel min-w-0 p-4 sm:p-5" aria-labelledby="tax-history-title">
      <h2 id="tax-history-title" className="crm-panel-heading scroll-mt-20">Уплачено по месяцам · {month.slice(0, 4)}</h2>
      <p className="mt-1 text-sm text-muted">Платежи учитываются по дате оплаты. Выберите месяц, чтобы увидеть суммы.</p>
      <ul className="my-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        {series.map(({ id, color, title }) => <li key={id} className="inline-flex items-center gap-1.5">
          <span className={`size-2.5 rounded-sm ${color}`} aria-hidden="true" />{title}
        </li>)}
      </ul>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-1.5 sm:gap-x-3">
        <div className="flex h-28 flex-col justify-between text-right text-[0.625rem] leading-none tabular-nums text-muted sm:h-40 sm:text-xs" aria-hidden="true">
          <span>{peak ? `${compact.format(scale)} ₽` : ""}</span>
          <span>{peak ? `${compact.format(scale / 2)} ₽` : ""}</span>
          <span>0 ₽</span>
        </div>
        <div className="relative grid grid-cols-12">
          <div className="pointer-events-none absolute inset-x-0 top-0 flex h-28 flex-col justify-between sm:h-40" aria-hidden="true">
            <span className="border-t border-line" /><span className="border-t border-line" /><span className="border-t border-line" />
          </div>
          {months.every(item => taxPaymentTotal(item) === null) && <p className="pointer-events-none absolute inset-x-0 top-8 z-10 text-center text-sm text-muted">За этот год ещё нет записей об оплате</p>}
          {months.map(item => (
            <button type="button" key={item.period} aria-pressed={item.period === selected.period}
              aria-label={`${periodLabel(item.period)}, ${amount(taxPaymentTotal(item))}`}
              onClick={() => setActive(item.period)}
              className="relative min-w-0 rounded text-[0.625rem] text-muted hover:bg-mist aria-pressed:bg-mist aria-pressed:font-semibold aria-pressed:text-ink sm:text-xs">
              <span aria-hidden="true" className="mx-auto flex h-28 w-1/2 max-w-10 flex-col-reverse overflow-hidden rounded-t-sm sm:h-40">
                {series.map(({ id, color }) => <span key={id} className={`w-full shrink-0 ${color}`} style={{ height: `${((item[id] ?? 0) / scale) * 100}%` }} />)}
              </span>
              <span className="block py-2">{periodShortLabel(item.period)}</span>
            </button>
          ))}
        </div>
      </div>
      <dl aria-live="polite" className="mt-2 grid grid-cols-2 gap-3 rounded-[var(--radius-control)] bg-mist px-3 py-2 sm:grid-cols-4">
        <div className="col-span-full font-medium capitalize text-ink">{periodLabel(selected.period)}</div>
        {[...series.map(({ id, title }) => ({ title, value: selected[id] })), { title: "Всего", value: taxPaymentTotal(selected) }].map(({ title, value }) => (
          <div key={title} className="min-w-0">
            <dt className="text-xs text-muted">{title}</dt>
            <dd className="break-words text-sm font-semibold tabular-nums text-ink">{amount(value)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
