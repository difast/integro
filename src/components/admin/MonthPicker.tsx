"use client";

import type { ReactNode } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { isPeriod, monthNames, shiftPeriod } from "@/lib/sales-plan/period";

const control = "min-h-9 rounded-[var(--radius-control)] border border-line-strong bg-white px-2 text-sm text-ink";
const years = Array.from({ length: 101 }, (_, i) => 2000 + i);

export function MonthPicker({ period, current, href, showCurrent = false }: {
  period: string;
  current: string;
  href: string;
  showCurrent?: boolean;
}) {
  const year = Number(period.slice(0, 4));
  const month = Number(period.slice(5));
  const [path, search] = href.split("?");
  const url = (target: string) => {
    const params = new URLSearchParams(search);
    params.set("period", target);
    return `${path}?${params}`;
  };
  const goTo = (y: number, m: number) => {
    window.location.assign(url(`${y}-${String(m).padStart(2, "0")}`));
  };
  const monthLink = (delta: number, label: string, icon: ReactNode) => {
    const target = shiftPeriod(period, delta);
    const classes = `${control} inline-flex min-w-9 items-center justify-center`;
    return isPeriod(target)
      ? <a href={url(target)} aria-label={label} className={classes}>{icon}</a>
      : <span className={`${classes} opacity-40`} aria-hidden="true">{icon}</span>;
  };

  return (
    <div role="group" aria-label="Выбор месяца" className="flex flex-wrap items-center gap-1.5">
      {monthLink(-1, "Предыдущий месяц", <ChevronLeft aria-hidden="true" size={16} />)}
      <select aria-label="Месяц" className={control} value={month} onChange={event => goTo(year, Number(event.target.value))}>
        {monthNames.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}
      </select>
      <select aria-label="Год" className={control} value={year} onChange={event => goTo(Number(event.target.value), month)}>
        {years.map(value => <option key={value} value={value}>{value}</option>)}
      </select>
      {monthLink(1, "Следующий месяц", <ChevronRight aria-hidden="true" size={16} />)}
      {(period !== current || showCurrent) && (
        <a href={url(current)} aria-label="Текущий месяц" title="Текущий месяц" className={`${control} inline-flex min-w-9 items-center justify-center gap-1`}>
          <CalendarDays aria-hidden="true" size={16} />
          <span className="hidden sm:inline">Текущий месяц</span>
        </a>
      )}
    </div>
  );
}
