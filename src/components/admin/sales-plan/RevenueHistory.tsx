"use client";

import { useState, type CSSProperties } from "react";
import { formatRub } from "@/lib/sales-plan/calc";
import { margin } from "@/lib/sales-plan/finance";
import { periodLabel, periodShortLabel } from "@/lib/sales-plan/period";

export type FinanceMonth = { period: string; plan: number | null; revenue: number | null; expenses: number };

const series = [
  { id: "plan", label: "План выручки", color: "border border-dashed border-bronze-deep bg-mist" },
  { id: "revenue", label: "Выручка", color: "bg-dark" },
  { id: "expenses", label: "Расходы", color: "bg-steel" },
] as const;

const scaleFormat = new Intl.NumberFormat("ru-RU", { notation: "compact", maximumFractionDigits: 1 });

export function RevenueHistory({ history, extended = false }: { history: FinanceMonth[]; extended?: boolean }) {
  const [older, setOlder] = useState(false);
  const [visible, setVisible] = useState<(typeof series)[number]["id"][]>(series.map(item => item.id));
  const plotted = series.filter(item => visible.includes(item.id));
  const months = older ? history.slice(0, -6) : history.slice(-6);
  const [active, setActive] = useState<string | null>(null);
  const selected = months.find((month) => month.period === active) ?? months.at(-1)!;
  const max = Math.max(...months.flatMap((month) => plotted.map(({ id }) => month[id] ?? 0)));
  const step = 10 ** Math.floor(Math.log10(max || 1));
  const ceiling = Math.ceil(max / step) * step || 1;
  const chartHeight = max > 0 ? "h-16 sm:h-32" : "h-10 sm:h-32";

  return (
    <div className="crm-panel p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className="text-base font-semibold text-ink">Динамика по месяцам</h2>
        {extended ? (
          <div className="flex flex-wrap gap-1" aria-label="Период графика">
            {[false, true].map((value) => (
              <button key={String(value)} type="button" aria-pressed={older === value} onClick={() => setOlder(value)} className="rounded-md px-2 py-1.5 text-xs text-ink hover:bg-mist aria-pressed:bg-mist aria-pressed:font-semibold">
                {value ? "Предыдущие 6 мес." : "Последние 6 мес."}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <div className="my-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
        {series.map(({ id, label, color }) => {
          const legend = <><span aria-hidden="true" className={`h-2.5 w-2.5 rounded-sm ${color}`} />{label}</>;
          return extended ? (
            <button key={id} type="button" aria-pressed={visible.includes(id)}
              className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 transition-colors hover:bg-mist aria-pressed:bg-mist"
              onClick={() => setVisible(active => active.includes(id)
                ? active.length === 1 ? active : active.filter(item => item !== id)
                : [...active, id])}>{legend}</button>
          ) : <span key={id} className="inline-flex items-center gap-1.5">{legend}</span>;
        })}
      </div>

      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-1.5 sm:gap-x-3">
        <div aria-hidden="true" className={`flex flex-col justify-between text-right text-[0.625rem] leading-none tabular-nums text-muted sm:text-xs ${chartHeight}`}>
          <span>{max > 0 ? `${scaleFormat.format(ceiling)} ₽` : ""}</span>
          <span>{max > 0 ? `${scaleFormat.format(ceiling / 2)} ₽` : ""}</span>
          <span>0 ₽</span>
        </div>
        <div className="relative grid grid-cols-6">
          {max === 0 ? <p className="pointer-events-none absolute inset-x-0 top-2 sm:top-7 z-10 text-center text-xs text-muted">За этот период суммы не внесены</p> : null}
          <div aria-hidden="true" className={`pointer-events-none absolute inset-x-0 top-0 flex flex-col justify-between ${chartHeight}`}>
            <span className="border-t border-line" /><span className="border-t border-line" /><span className="border-t border-line" />
          </div>
          {months.map((month, index) => (
            <button
              key={month.period}
              type="button"
              aria-label={periodLabel(month.period)}
              aria-pressed={selected.period === month.period}
              onClick={() => setActive(month.period)}
              onPointerEnter={event => { if (event.pointerType === "mouse") setActive(month.period); }}
              style={{ "--chart-delay": `${index * 45}ms` } as CSSProperties}
              className="relative min-w-0 rounded-sm px-0.5 text-[0.625rem] text-muted hover:bg-mist/70 aria-pressed:bg-mist/70 aria-pressed:font-semibold aria-pressed:text-ink transition-colors sm:px-2 sm:text-xs"
            >
              <span aria-hidden="true" className={`flex items-end justify-center gap-px sm:gap-1 ${chartHeight}`}>
                {plotted.map(({ id, color }) => {
                  const value = month[id] ?? 0;
                  return <span key={id} className={`crm-chart-fill-y w-1/4 max-w-7 rounded-t-sm ${value > 0 ? color : ""}`} style={{ height: value > 0 ? `max(2px, ${(value / ceiling) * 100}%)` : 0 }} />;
                })}
              </span>
              <span className="block py-1.5">{periodShortLabel(month.period)}</span>
            </button>
          ))}
        </div>
      </div>

      <dl aria-live="polite" className="mt-2 grid grid-cols-4 gap-x-2 gap-y-1.5 border-t border-line pt-2 text-[0.6875rem] sm:gap-x-3 sm:text-xs">
        <div className="col-span-full font-medium text-ink">{periodLabel(selected.period)}</div>
        {[...series.map(({ id, label }) => ({ label, amount: selected[id] })), { label: "Маржа", amount: margin(selected.revenue, selected.expenses).amount }].map(({ label, amount }) => (
          <div key={label} className="min-w-0">
            <dt className="text-muted">{label}</dt>
            <dd className="break-words font-semibold tabular-nums text-ink">{formatRub(amount, true)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
