"use client";

import { useId } from "react";

export type TrendSeries = { key: string; label: string; color: string; dashed?: boolean; values: (number | null)[] };

const W = 720;
const H = 160;

export function TrendPlot({ series, ticks, active, onSelect, format, bounds, compact = false, showZero = false }: {
  series: TrendSeries[];
  ticks: { key: string; short: string; label: string }[];
  active: number;
  onSelect: (index: number) => void;
  format: (value: number) => string;
  bounds?: [number, number];
  compact?: boolean;
  showZero?: boolean;
}) {
  const id = useId();
  const values = series.flatMap(line => line.values.filter((value): value is number => value !== null));
  const [min, max] = bounds ?? [Math.min(0, ...values), Math.max(1, ...values)];
  const y = (value: number) => H - (value - min) / (max - min) * H;
  const x = (index: number) => (index + 0.5) / ticks.length * W;
  const step = Math.max(1, Math.ceil((ticks.length - 1) / 4));
  const empty = showZero ? values.length === 0 : !values.some(Boolean);
  const height = empty && compact ? "h-9 sm:h-28" : compact ? "h-20 sm:h-36" : "h-36 sm:h-52";

  return (
    <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-2 sm:gap-x-3">
      <div aria-hidden="true" className={`flex ${height} flex-col justify-between text-right text-[0.625rem] leading-none tabular-nums text-muted sm:text-xs`}>
        {[max, (min + max) / 2, min].map((tick, index) => <span key={index}>{!empty || index === 2 ? format(tick) : ""}</span>)}
      </div>
      <div className={`relative ${height}`}>
        <svg aria-hidden="true" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
          <defs>
            {series.map(line => <linearGradient id={`${id}-${line.key}`} key={line.key} x2="0" y2="1">
              <stop stopColor={line.color} stopOpacity=".22" />
              <stop offset="1" stopColor={line.color} stopOpacity="0" />
            </linearGradient>)}
          </defs>
          {[0, H / 2, H].map(tick => <path key={tick} d={`M0 ${tick}H${W}`} stroke="var(--color-line)" strokeDasharray={tick === H ? undefined : "4 5"} vectorEffect="non-scaling-stroke" />)}
          {min < 0 && <path d={`M0 ${y(0)}H${W}`} stroke="var(--color-muted)" opacity=".4" vectorEffect="non-scaling-stroke" />}
          <g key={series.map(line => line.key).join(":")} className="crm-plot-reveal">
            {series.map((line, index) => {
              const segments: [number, number][][] = [];
              let segment: [number, number][] = [];
              for (const [i, value] of line.values.entries()) {
                if (value === null) {
                  if (segment.length) segments.push(segment);
                  segment = [];
                } else segment.push([x(i), y(value)]);
              }
              if (segment.length) segments.push(segment);
              return <g key={line.key}>
                {segments.map((points, i) => {
                  const first = points[0]!, last = points.at(-1)!;
                  const path = "M" + points.map(point => point.join(",")).join("L");
                  return <g key={i}>
                    {index === 0 && points.length > 1 && <path d={`${path}L${last[0]},${y(0)}L${first[0]},${y(0)}Z`} fill={`url(#${id}-${line.key})`} />}
                    <path d={path} stroke={line.color} strokeWidth="2.5" strokeDasharray={line.dashed ? "6 5" : undefined} vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeLinejoin="round" fill="none" />
                  </g>;
                })}
              </g>;
            })}
          </g>
        </svg>
        {active >= 0 && <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 z-10 w-px bg-line-strong transition-[left] duration-200"
          style={{ left: `${x(active) / W * 100}%` }}>
          {series.map(line => {
            const value = line.values[active];
            return value == null ? null : <span key={line.key} className="absolute left-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-sm"
              style={{ top: `${y(value) / H * 100}%`, background: line.color }} />;
          })}
        </div>}
        {empty && <p className="pointer-events-none absolute inset-0 grid place-items-center text-xs text-muted">За период нет значений для графика</p>}
        <div className="absolute inset-0 flex">
          {ticks.map((tick, index) => <button key={tick.key} type="button" aria-label={tick.label} aria-pressed={active === index}
            className="min-w-0 flex-1 rounded-md hover:bg-mist/45 focus-visible:z-20 focus-visible:outline-2 focus-visible:outline-dark"
            onClick={() => onSelect(index)} onPointerEnter={event => { if (event.pointerType === "mouse") onSelect(index); }} />)}
        </div>
      </div>
      <div aria-hidden="true" className="relative col-start-2 mt-1 h-4 text-[0.625rem] tabular-nums text-muted sm:text-xs">
        {ticks.map((tick, i) => {
          const last = i === ticks.length - 1;
          if (i !== 0 && !last && (i % step !== 0 || ticks.length - 1 - i < step / 2)) return null;
          const edge = ticks.length > 8 && (i === 0 || last);
          return <span key={tick.key} className={`absolute whitespace-nowrap ${edge ? i === 0 ? "left-0" : "right-0" : "-translate-x-1/2"}`}
            style={edge ? undefined : { left: `${x(i) / W * 100}%` }}>{tick.short}</span>;
        })}
      </div>
    </div>
  );
}
