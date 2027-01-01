"use client";

import { useState, type CSSProperties } from "react";
import { formatPercent, ratio } from "@/lib/analytics/filters";
import type { SalesTrend, SalesTrendPoint } from "@/lib/analytics/repository";

const dayFormat = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", timeZone: "UTC" });
const fullDate = new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeZone: "UTC" });
const monthFormat = new Intl.DateTimeFormat("ru-RU", { month: "short", year: "2-digit", timeZone: "UTC" });
const shortDate = (value: string) => dayFormat.format(new Date(value));
const period = (point: SalesTrendPoint) => fullDate.formatRange(new Date(point.from), new Date(point.to));
const groupLabel = { day: "По дням", week: "По неделям", month: "По месяцам" };

export function SalesTrendChart({ trend }: { trend: SalesTrend }) {
  const [mode, setMode] = useState<"conversion" | "total">("conversion");
  const [selectedDay, setSelectedDay] = useState<string>();
  const { points, unit } = trend;
  const latest = points.findLast(point => point.requests > 0) ?? points.at(-1);
  const selected = points.find(point => point.from === selectedDay) ?? latest;
  const max = mode === "conversion" ? 100 : Math.max(1, ...points.map(point => point.requests));
  const spacing = Math.max(1, Math.ceil((points.length - 1) / 3));

  return (
    <section aria-labelledby="sales-trend" className="crm-panel min-w-0 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="sales-trend" className="crm-panel-heading">Динамика продаж</h2>
          <p className="mt-1 text-sm text-muted">{groupLabel[unit]} · по дате создания заявки</p>
        </div>
        <div role="group" aria-label="Показатель графика" className="inline-flex rounded-[var(--radius-control)] border border-line bg-mist p-0.5">
          {([{ key: "conversion", label: "Конверсия" }, { key: "total", label: "Количество" }] as const).map(item => (
            <button key={item.key} type="button" aria-pressed={mode === item.key} onClick={() => setMode(item.key)}
              className="min-h-9 rounded-md px-2.5 text-xs font-medium text-ink hover:bg-white aria-pressed:bg-dark aria-pressed:text-white">
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {!points.some(point => point.requests > 0) ? (
        <p className="mt-5 rounded-lg bg-mist px-4 py-6 text-sm text-muted">За выбранный период заявок нет.</p>
      ) : <>
        <div className="mt-4 grid grid-cols-[2.1rem_minmax(0,1fr)] gap-x-2">
          <div aria-hidden="true" className="flex h-32 flex-col justify-between text-right text-xs text-muted tabular-nums">
            <span>{mode === "conversion" ? "100%" : max}</span>
            <span>{mode === "conversion" ? "0%" : "0"}</span>
          </div>
          <div className="relative border-y border-line">
            <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-line" />
            <div className="relative flex h-32 items-end gap-px sm:gap-0.5">
              {points.map((point, index) => {
                const percent = ratio(point.won, point.requests);
                const active = selected?.from === point.from;
                return <button key={point.from} type="button" style={{ "--chart-delay": `${Math.min(index, 14) * 24}ms` } as CSSProperties} aria-pressed={active} onClick={() => setSelectedDay(point.from)} onPointerEnter={event => { if (event.pointerType === "mouse") setSelectedDay(point.from); }}
                  aria-label={`${period(point)}: заявок ${point.requests}, выиграно ${point.won}, конверсия ${formatPercent(percent)}`}
                  className="relative flex h-full min-w-0 flex-1 items-end justify-center rounded-t-sm hover:bg-mist focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-bronze-deep aria-pressed:bg-mist">
                  {mode === "conversion" ? (
                    <span aria-hidden="true" className={`crm-chart-fill-y w-4/5 rounded-t-sm ${active ? "bg-dark" : "bg-bronze"}`}
                      style={{ height: `${(percent.value ?? 0) * 100}%`, minHeight: percent.value === null ? 0 : 2 }} />
                  ) : (
                    <span aria-hidden="true" className="crm-chart-fill-y relative w-4/5 rounded-t-sm bg-bronze/40" style={{ height: `${point.requests / max * 100}%` }}>
                      <span className="absolute inset-x-0 bottom-0 rounded-t-sm bg-dark" style={{ height: `${(percent.value ?? 0) * 100}%` }} />
                    </span>
                  )}
                  {active && <span aria-hidden="true" className="absolute -bottom-[3px] h-1 w-1 rounded-full bg-dark" />}
                </button>;
              })}
            </div>
          </div>
          <div aria-hidden="true" className="col-start-2 mt-1 flex justify-between gap-1 text-xs text-muted tabular-nums">
            {points.filter((point, index) => index % spacing === 0 || point === points.at(-1))
              .map(point => <span key={point.from}>{unit === "month" ? monthFormat.format(new Date(point.from)) : shortDate(point.from)}</span>)}
          </div>
        </div>
        {mode === "total" && <p className="mt-2 text-xs text-muted">Бронзовый — все заявки, тёмный — выигранные.</p>}
        {selected && <dl aria-live="polite" className="mt-4 grid grid-cols-3 gap-2 rounded-lg bg-mist p-3 text-sm" data-testid="trend-selection">
          <div className="col-span-3 text-xs font-medium text-muted">{period(selected)}</div>
          <div><dt className="text-xs text-muted">Заявки</dt><dd className="font-semibold tabular-nums">{selected.requests}</dd></div>
          <div><dt className="text-xs text-muted">Выиграно</dt><dd className="font-semibold tabular-nums">{selected.won}</dd></div>
          <div><dt className="text-xs text-muted">Конверсия</dt><dd className="font-semibold tabular-nums">{formatPercent(ratio(selected.won, selected.requests))}</dd></div>
        </dl>}
        <p className="mt-2 text-xs text-muted">Выигранные на сегодня среди заявок каждой группы. Нажмите на столбец, чтобы увидеть числа.</p>
      </>}
    </section>
  );
}
