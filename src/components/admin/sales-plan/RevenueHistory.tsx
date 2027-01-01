"use client";

import { useState } from "react";
import { TrendPlot } from "@/components/admin/TrendPlot";
import { formatRub } from "@/lib/sales-plan/calc";
import { margin } from "@/lib/sales-plan/finance";
import { periodLabel, periodShortLabel } from "@/lib/sales-plan/period";

export type FinanceMonth = { period: string; plan: number | null; revenue: number | null; expenses: number };

const series = [
  { id: "revenue", label: "Выручка", color: "var(--color-dark)" },
  { id: "plan", label: "План выручки", color: "#946026" },
  { id: "expenses", label: "Расходы", color: "var(--color-steel)" },
  { id: "margin", label: "Маржа", color: "var(--color-success)" },
] as const;
type Metric = (typeof series)[number]["id"];
const amount = (month: FinanceMonth, id: Metric) => id === "margin" ? margin(month.revenue, month.expenses).amount : month[id];
const scale = new Intl.NumberFormat("ru-RU", { notation: "compact", maximumFractionDigits: 1 });

export function RevenueHistory({ history, extended = false }: { history: FinanceMonth[]; extended?: boolean }) {
  const [older, setOlder] = useState(false);
  const [visible, setVisible] = useState<Metric[]>(["revenue", "plan", "expenses"]);
  const [active, setActive] = useState<number>();
  const months = older ? history.slice(0, -6) : history.slice(-6);
  const index = active ?? months.length - 1;
  const selected = months[index];
  if (!selected) return null;

  return (
    <section aria-label="Динамика по месяцам" className="crm-panel min-w-0 overflow-hidden p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className="text-base font-semibold text-ink">Динамика по месяцам</h2>
        {extended && <div role="group" aria-label="Период графика" className="inline-flex gap-1 rounded-lg bg-mist p-1">
          {[false, true].map(value =>
            <button key={String(value)} type="button" aria-pressed={older === value} onClick={() => { setOlder(value); setActive(undefined); }}
              className="rounded-md px-2 py-1.5 text-xs text-ink aria-pressed:bg-white aria-pressed:shadow-sm">
              {value ? "Предыдущие 6 мес." : "Последние 6 мес."}
            </button>
          )}
        </div>}
      </div>
      <div className="my-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
        {series.filter(item => extended || item.id !== "margin").map(({ id, label, color }) => {
          const mark = <><span aria-hidden="true" className="h-0.5 w-3 rounded" style={{ background: color }} />{label}</>;
          return extended ? <button key={id} type="button" aria-pressed={visible.includes(id)} disabled={visible.length === 1 && visible.includes(id)}
            className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 transition-colors hover:bg-mist aria-pressed:bg-mist aria-pressed:text-ink"
            onClick={() => setVisible(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id])}>{mark}</button>
            : <span key={id} className="inline-flex items-center gap-1.5">{mark}</span>;
        })}
      </div>
      <div className="rounded-lg bg-linear-to-b from-mist/55 to-white px-2 pt-2 sm:px-3 sm:pt-3">
        <TrendPlot key={String(older)} compact={!extended} active={index} onSelect={setActive}
          ticks={months.map(month => ({ key: month.period, short: periodShortLabel(month.period), label: periodLabel(month.period) }))}
          format={value => `${scale.format(value)} ₽`}
          series={series.filter(line => visible.includes(line.id)).map(line => ({
            key: line.id, label: line.label, color: line.color, dashed: line.id === "plan", values: months.map(month => amount(month, line.id)),
          }))} />
      </div>
      <dl aria-live="polite" className="mt-2 grid grid-cols-4 gap-x-2 gap-y-1.5 border-t border-line pt-2 text-[0.6875rem] sm:gap-x-3 sm:text-xs">
        <div className="col-span-full font-medium text-ink">{periodLabel(selected.period)}</div>
        {series.map(({ id, label }) => <div key={id} className="min-w-0">
          <dt className="text-muted">{label}</dt>
          <dd className="break-words font-semibold tabular-nums text-ink">{formatRub(amount(selected, id), true)}</dd>
        </div>)}
      </dl>
    </section>
  );
}
