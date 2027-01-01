"use client";

import { useState } from "react";
import { TrendPlot } from "@/components/admin/TrendPlot";
import { formatPercent, ratio } from "@/lib/analytics/filters";
import type { SalesTrend } from "@/lib/analytics/repository";

const date = new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeZone: "UTC" });
const day = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", timeZone: "UTC" });
const wonColor = "#247264";
const month = new Intl.DateTimeFormat("ru-RU", { month: "short", year: "2-digit", timeZone: "UTC" });

export function SalesTrendChart({ trend }: { trend: SalesTrend }) {
  const [mode, setMode] = useState<"conversion" | "total">("total");
  const [selectedDay, setSelectedDay] = useState<number>();
  const { points, unit } = trend;
  const active = selectedDay ?? points.findLastIndex(point => point.requests > 0);
  const selected = points[active];
  const modeConversion = mode === "conversion";
  const names = { day: "По дням", week: "По неделям", month: "По месяцам" };
  const ticks = points.map(point => ({
    key: point.from,
    short: (unit === "month" ? month : day).format(new Date(point.from)),
    label: `${date.formatRange(new Date(point.from), new Date(point.to))}: заявок ${point.requests}, выиграно ${point.won}, конверсия ${formatPercent(ratio(point.won, point.requests))}`,
  }));

  return (
    <section aria-labelledby="sales-trend" className="crm-panel min-w-0 overflow-hidden p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="sales-trend" className="text-lg font-semibold text-ink">Динамика продаж</h2>
          <p className="mt-0.5 text-sm text-muted">{names[unit]} · по дате заявки</p>
        </div>
        <div role="group" aria-label="Показатель графика" className="inline-flex rounded-lg bg-mist p-1">
          {([{ key: "total", label: "Количество" }, { key: "conversion", label: "Конверсия" }] as const).map(item =>
            <button key={item.key} type="button" aria-pressed={mode === item.key} onClick={() => setMode(item.key)}
              className="min-h-8 rounded-md px-2.5 text-xs font-medium text-ink aria-pressed:bg-white aria-pressed:shadow-sm">{item.label}</button>
          )}
        </div>
      </div>
      <div className="mt-4 rounded-xl border border-line bg-linear-to-b from-mist/60 to-white px-2 pt-5 pb-3 sm:px-4">
        <TrendPlot ticks={ticks} active={active} onSelect={setSelectedDay}
          bounds={modeConversion ? [0, 100] : undefined}
          format={value => modeConversion ? `${value} %` : value.toLocaleString("ru-RU", {maximumFractionDigits: 1})}
          series={modeConversion
            ? [{ key: "conversion", label: "Конверсия", color: "var(--color-dark)", values: points.map(point => point.requests ? point.won / point.requests * 100 : null) }]
            : [{ key: "requests", label: "Заявки", color: "var(--color-dark)", values: points.map(point => point.requests) },
               { key: "won", label: "Выиграно", color: wonColor, values: points.map(point => point.won) }]} />
      </div>
      {selected && <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm tabular-nums" data-testid="trend-selection">
        <div><dt className="text-xs text-muted">Период</dt><dd className="font-semibold">{date.formatRange(new Date(selected.from), new Date(selected.to))}</dd></div>
        <div><dt className="text-xs text-dark">Заявки</dt><dd className="font-semibold">{selected.requests}</dd></div>
        <div><dt className="text-xs" style={{ color: wonColor }}>Выиграно</dt><dd className="font-semibold">{selected.won}</dd></div>
        <div><dt className="text-xs text-muted">Конверсия</dt><dd className="font-semibold">{formatPercent(ratio(selected.won, selected.requests))}</dd></div>
      </dl>}
    </section>
  );
}
