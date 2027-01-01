"use client";

import { useState } from "react";
import { TrendPlot } from "@/components/admin/TrendPlot";
import { formatPercent, ratio } from "@/lib/analytics/filters";
import type { SalesTrend, SalesTrendPoint } from "@/lib/analytics/repository";

const date = new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeZone: "UTC" });
const day = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", timeZone: "UTC" });
const modes = {
  requests: { label: "Заявки", color: "var(--color-dark)", value: (point: SalesTrendPoint) => point.requests },
  won: { label: "Выигранные сделки", color: "#247264", value: (point: SalesTrendPoint) => point.won },
  conversion: { label: "Конверсия", color: "var(--color-dark)", value: (point: SalesTrendPoint) =>
    point.requests ? point.won / point.requests * 100 : null },
};
type Mode = keyof typeof modes;
const month = new Intl.DateTimeFormat("ru-RU", { month: "short", year: "2-digit", timeZone: "UTC" });

export function SalesTrendChart({ trend }: { trend: SalesTrend }) {
  const [mode, setMode] = useState<Mode>("requests");
  const [selectedDay, setSelectedDay] = useState<number>();
  const { points, unit } = trend;
  const active = selectedDay ?? Math.max(0, points.findLastIndex(point => point.requests > 0));
  const selected = points[active];
  const modeConversion = mode === "conversion";
  const series = modes[mode];
  const values = points.map(series.value);
  const ceiling = Math.max(2, Math.ceil(Math.max(0, ...values.map(value => value ?? 0)) / 2) * 2);
  const selectedValue = selected ? series.value(selected) : null;
  const formatValue = (value: number) => modeConversion
    ? `${value.toLocaleString("ru-RU", { maximumFractionDigits: 1 })} %`
    : value.toLocaleString("ru-RU", { maximumFractionDigits: 1 });
  const names = { day: "По дням", week: "По неделям", month: "По месяцам" };
  const ticks = points.map(point => {
    const value = series.value(point);
    return {
      key: point.from,
      short: (unit === "month" ? month : day).format(new Date(point.from)),
      label: `${date.formatRange(new Date(point.from), new Date(point.to))} · ${series.label}: ${value === null ? "—" : formatValue(value)}`,
    };
  });

  return (
    <section aria-labelledby="sales-trend" className="crm-panel min-w-0 overflow-hidden p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="sales-trend" className="text-lg font-semibold text-ink">Динамика продаж</h2>
          <p className="mt-0.5 text-sm text-muted">{names[unit]} · по дате заявки</p>
        </div>
        <div role="group" aria-label="Показатель графика" className="inline-flex flex-wrap rounded-lg bg-mist p-1">
          {(Object.keys(modes) as Mode[]).map(key => (
            <button key={key} type="button" aria-pressed={mode === key} onClick={() => setMode(key)}
              className="min-h-8 rounded-md px-2.5 text-xs font-medium text-ink aria-pressed:bg-white aria-pressed:shadow-sm">{modes[key].label}</button>
          ))}
        </div>
      </div>
      <div className="mt-4 rounded-xl border border-line bg-linear-to-b from-mist/60 to-white px-2 pt-5 pb-3 sm:px-4">
        <TrendPlot ticks={ticks} active={active} onSelect={setSelectedDay} showZero
          bounds={[0, modeConversion ? 100 : ceiling]}
          format={formatValue}
          series={[{ key: mode, label: series.label, color: series.color, values }]} />
      </div>
      {selected && <dl className="mt-3 flex flex-wrap items-baseline gap-x-5 gap-y-2 text-sm tabular-nums" data-testid="trend-selection">
        <div><dt className="text-xs text-muted">Период</dt><dd className="font-semibold">{date.formatRange(new Date(selected.from), new Date(selected.to))}</dd></div>
        <div><dt className="text-xs text-muted">{series.label}</dt><dd className="font-semibold" style={{ color: series.color }}>
          {modeConversion ? formatPercent(ratio(selected.won, selected.requests)) : selectedValue === null ? "—" : formatValue(selectedValue)}
        </dd></div>
        {modeConversion && selected.requests > 0 && <div><dt className="text-xs text-muted">Выиграно из заявок</dt><dd className="font-semibold">{selected.won} из {selected.requests}</dd></div>}
      </dl>}
    </section>
  );
}
