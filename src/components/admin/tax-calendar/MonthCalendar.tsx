import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { periodLabel } from "@/lib/sales-plan/period";
import { dateLabel, taxStatuses, type TaxStatus } from "@/lib/tax-calendar/model";

const weekdays = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const dayColors: Record<TaxStatus, string> = {
  review: "border-amber-200 bg-amber-50 text-amber-950",
  expected: "border-slate-200 bg-slate-100 text-dark",
  overdue: "border-red-200 bg-red-50 text-red-900",
  paid: "border-emerald-200 bg-emerald-50 text-emerald-900",
  filed: "border-emerald-200 bg-emerald-50 text-emerald-900",
  excluded: "border-line bg-white text-muted",
};
const priority = ["overdue", "review", "expected", "paid", "filed", "excluded"] as const;

export function MonthCalendar({ month, today, day, dates, previous, next, allDays }: {
  month: string; today: string; day: string; dates: Record<string, { href: string; statuses: TaxStatus[] }>;
  previous: string | null; next: string | null; allDays: string;
}) {
  const year = Number(month.slice(0, 4));
  const monthIndex = Number(month.slice(5)) - 1;
  const offset = (new Date(Date.UTC(year, monthIndex, 1)).getUTCDay() + 6) % 7;
  const last = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const cells = Math.ceil((offset + last) / 7) * 7;
  const heading = periodLabel(month);
  const arrow = "inline-flex size-9 items-center justify-center rounded-[var(--radius-control)] border border-line text-dark hover:bg-mist";
  const legends = [{ status: "expected", label: "Ожидается" }, { status: "review", label: "Требует проверки" },
    { status: "overdue", label: "Просрочено" }, { status: "paid", label: "Исполнено" }] as const;

  return (
    <section className="crm-panel min-w-0 p-3 sm:p-5" aria-labelledby="tax-calendar-title">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="crm-panel-heading" id="tax-calendar-title">Календарь сроков</h2>
          <p className="mt-1 text-sm font-medium capitalize text-muted">{heading}</p>
        </div>
        <nav className="flex gap-1" aria-label="Месяцы календаря">
          {previous && <Link href={previous} className={arrow} aria-label="Предыдущий месяц"><ChevronLeft size={18} aria-hidden="true" /></Link>}
          {next && <Link href={next} className={arrow} aria-label="Следующий месяц"><ChevronRight size={18} aria-hidden="true" /></Link>}
        </nav>
      </div>
      <div className="mt-4 grid grid-cols-7 gap-1 text-center text-xs text-muted sm:gap-1.5" aria-hidden="true">
        {weekdays.map(name => <span key={name} className="pb-1">{name}</span>)}
      </div>
      <ol className="grid grid-cols-7 gap-1 sm:gap-1.5" aria-label={heading}>
        {Array.from({ length: cells }, (_, i) => {
          const number = i - offset + 1;
          if (number < 1 || number > last) return <li aria-hidden="true" key={i} className="min-w-0" />;
          const date = `${month}-${String(number).padStart(2, "0")}`;
          const cell = dates[date];
          const statuses = cell?.statuses ?? [];
          const dominant = priority.find(status => statuses.includes(status));
          const tone = dominant ? dayColors[dominant] : "border-line bg-white text-muted";
          const base = `flex min-h-10 min-w-0 flex-col items-center justify-center rounded-[var(--radius-control)] border py-0.5 tabular-nums sm:min-h-12 sm:flex-row sm:gap-2 ${tone}`;
          const current = date === today ? " font-bold underline underline-offset-2" : "";
          const active = date === day ? " ring-2 ring-dark ring-inset" : "";
          return (
            <li key={i} className="min-w-0">
              {cell ? <Link href={date === day ? allDays : cell.href}
                className={`${base}${current}${active} font-semibold hover:border-dark focus-visible:outline-2 focus-visible:outline-offset-1`}
                aria-current={date === day ? "date" : undefined}
                aria-label={`${dateLabel(date)}, событий ${statuses.length}. ${[...new Set(statuses)].map(status => taxStatuses[status]).join(", ")}`}>
                <time dateTime={date}>{number}</time>
                <span aria-hidden="true" className="text-[0.625rem] leading-none opacity-80 sm:text-xs">{statuses.length}</span>
              </Link> : <time dateTime={date} className={`${base}${current}`} title={dateLabel(date)}>{number}</time>}
            </li>
          );
        })}
      </ol>
      <ul className="mt-4 flex flex-wrap gap-x-3 gap-y-1.5 text-xs text-muted" aria-label="Цвета дат">
        {legends.map(({ status, label }) => <li key={status} className="inline-flex items-center gap-1.5">
          <span className={`size-3 rounded-sm border ${dayColors[status]}`} aria-hidden="true" />{label}
        </li>)}
      </ul>
    </section>
  );
}
