"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { CalendarDays, ChevronLeft, ChevronRight, SlidersHorizontal } from "lucide-react";
import { financeSections, financeUrl, type FinanceSection } from "@/lib/sales-plan/finance";
import { isPeriod, monthNames, shiftPeriod } from "@/lib/sales-plan/period";

const periodControl = "min-h-9 rounded-[var(--radius-control)] border border-line-strong bg-white px-2 text-sm text-ink";

export function FinanceWorkspace({ period, current, view, panels }: {
  period: string;
  current: string;
  view: FinanceSection;
  panels: Record<FinanceSection, ReactNode>;
}) {
  const year = Number(period.slice(0, 4));
  const month = Number(period.slice(5));
  const years = Array.from({ length: 101 }, (_, i) => 2000 + i);
  const goTo = (y: number, m: number) => {
    const next = `${y}-${String(m).padStart(2, "0")}`;
    if (next !== period) window.location.assign(financeUrl(next, view));
  };
  const monthLink = (delta: number, label: string, icon: ReactNode) => {
    const target = shiftPeriod(period, delta);
    const classes = `${periodControl} inline-flex min-w-9 items-center justify-center`;
    return isPeriod(target) ? (
      // Use a full navigation so the browser can warn about an unsaved plan or expense.
      <a href={financeUrl(target, view)} aria-label={label} className={classes}>{icon}</a>
    ) : <span className={`${classes} opacity-40`} aria-hidden="true">{icon}</span>;
  };

  return (
    <div className="finance-workspace container-page mt-3 min-w-0 lg:mt-6">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h1 className="crm-page-title">Финансы</h1>
        <div className="flex flex-wrap items-center gap-1.5">
          {monthLink(-1, "Предыдущий месяц", <ChevronLeft aria-hidden="true" size={16} />)}
          <select aria-label="Месяц" className={periodControl} value={month} onChange={(event) => goTo(year, Number(event.target.value))}>
            {monthNames.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}
          </select>
          <select aria-label="Год" className={periodControl} value={year} onChange={(event) => goTo(Number(event.target.value), month)}>
            {years.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
          {monthLink(1, "Следующий месяц", <ChevronRight aria-hidden="true" size={16} />)}
          {period !== current ? (
            <a href={financeUrl(current, view)} aria-label="Текущий месяц" title="Текущий месяц" className={`${periodControl} inline-flex min-w-9 items-center justify-center gap-1`}>
              <CalendarDays aria-hidden="true" size={16} />
              <span className="hidden sm:inline">Текущий месяц</span>
            </a>
          ) : null}
        </div>
      </div>

      <nav aria-label="Разделы финансов" className="mt-3 flex flex-wrap gap-1.5 border-b border-line pb-2.5">
        {financeSections.map(({ id, label }) => (
          <Link
            key={id}
            href={financeUrl(period, id)}
            aria-current={view === id ? "page" : undefined}
            aria-label={label}
            title={id === "directions" ? label : undefined}
            scroll={false}
            className={`inline-flex items-center rounded-[var(--radius-control)] px-1.5 py-2 text-xs font-medium sm:px-3 sm:text-sm ${view === id ? "bg-dark text-white" : "text-ink hover:bg-mist"}`}
          >
            {id === "directions" ? <SlidersHorizontal aria-hidden="true" size={16} className="sm:hidden" /> : null}
            <span className={id === "directions" ? "hidden sm:inline" : undefined}>{label}</span>
          </Link>
        ))}
      </nav>

      {financeSections.map(({ id, label }) => (
        <section key={id} aria-label={label} hidden={view !== id} className="mt-3">
          {panels[id]}
        </section>
      ))}
    </div>
  );
}
