import type { Metadata } from "next";
import Link from "next/link";
import { ChevronDown, MousePointer2 } from "lucide-react";
import { company } from "@/config/company";
import { requireAdminPage } from "@/lib/admin/auth";
import { describeDbError } from "@/lib/db";
import {
  clickPlacements,
  messengerKeys,
  messengerLabels,
  parseStatsPeriod,
  placementLabels,
  statsPeriods,
  type MessengerKey,
  type StatsPeriod,
} from "@/lib/stats/clicks";
import { getClickStats } from "@/lib/stats/repository";

export const metadata: Metadata = { title: "Переходы в мессенджеры" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const brandColors: Record<MessengerKey, string> = {
  whatsapp: "#25D366",
  telegram: "#26A5E4",
  max: "#7B5CFA",
};

const thClass = "px-2 py-3 font-medium sm:px-4";
const tdNumClass = "px-2 py-3 text-right tabular-nums sm:px-4";
const moscowDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Moscow" });
const dayMs = 24 * 60 * 60 * 1000;

async function loadStats(period: StatsPeriod) {
  try {
    const now = Date.now();
    return { stats: await getClickStats(period.days), now, failed: false as const };
  } catch (error) {
    console.error("[admin] failed to load click stats:", describeDbError(error));
    return { failed: true as const };
  }
}

function formatDay(day: string): string {
  const [year, month, date] = day.split("-");
  return `${date}.${month}.${year}`;
}

export default async function AdminStatsPage({ searchParams }: Props) {
  await requireAdminPage();
  const period = parseStatsPeriod((await searchParams).period);
  const data = await loadStats(period);

  if (data.failed) {
    return (
      <div className="container-page mt-10">
        <div role="alert" className="rounded-[var(--radius-card)] border-l-[3px] border-danger bg-white p-6">
          <h1 className="text-[1.25rem]">База данных недоступна</h1>
          <p className="mt-2 text-muted">Не удалось получить статистику. Обновите страницу чуть позже.</p>
        </div>
      </div>
    );
  }

  const { stats, now } = data;
  // Колонки — мессенджеры, которые сейчас есть на сайте, и те, по которым уже были переходы.
  const columns = messengerKeys.filter(
    (key) => company.contacts.messengers[key].href || (stats.byMessenger[key] ?? 0) > 0,
  );

  const placementRows = clickPlacements
    .map((placement) => {
      const counts = Object.fromEntries(
        columns.map((key) => [
          key,
          stats.byPlacement.find((row) => row.placement === placement && row.messenger === key)?.count ?? 0,
        ]),
      ) as Record<MessengerKey, number>;
      return { placement, counts, total: columns.reduce((sum, key) => sum + counts[key], 0) };
    })
    .filter((row) => row.total > 0)
    .sort((a, b) => b.total - a.total);

  const days = [...new Set(stats.byDay.map((row) => row.day))].map((day) => {
    const counts = Object.fromEntries(
      columns.map((key) => [key, stats.byDay.find((row) => row.day === day && row.messenger === key)?.count ?? 0]),
    ) as Record<MessengerKey, number>;
    return { day, counts, total: columns.reduce((sum, key) => sum + counts[key], 0) };
  });

  const maxPage = stats.topPages[0]?.count ?? 0;
  const countByDate = new Map(days.map(({ day, total }) => [day, total]));
  const chartDays = period.days ?? 90;
  const timeSeries = Array.from({ length: chartDays + 1 }, (_, index) => {
    const day = moscowDay.format(now - (chartDays - index) * dayMs);
    return { day, total: countByDate.get(day) ?? 0 };
  });
  const peak = Math.max(0, ...timeSeries.map(({ total }) => total));

  return (
    <div className="container-page mt-8 lg:mt-10">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div>
          <h1 className="crm-page-title">Переходы в мессенджеры</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted">
            Нажатия на кнопки WhatsApp, Telegram и MAX на сайте. Одно нажатие считается одним переходом.
          </p>
        </div>
        <nav aria-label="Период" className="crm-panel px-3">
          <ul className="flex flex-wrap gap-x-3">
            {statsPeriods.map((item) => (
              <li key={item.value}>
                <Link
                  href={item.value === "30" ? "/admin/statistika" : `/admin/statistika?period=${item.value}`}
                  aria-current={item.value === period.value ? "page" : undefined}
                  className="crm-status-tab"
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </header>

      <dl className="mt-6 grid grid-cols-2 gap-3 xl:grid-cols-4">
        <div className="rounded-[var(--radius-card)] bg-dark p-4 text-white sm:p-5">
          <dt className="text-[0.8125rem] text-on-dark">Всего переходов</dt>
          <dd className="mt-2 text-[1.75rem] leading-tight font-medium tabular-nums" data-testid="clicks-total">
            {stats.total}
          </dd>
        </div>
        {columns.map((key) => (
          <div key={key} className="crm-panel p-4 sm:p-5">
            <dt className="flex items-center gap-2 text-[0.8125rem] text-muted">
              <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ backgroundColor: brandColors[key] }} />
              {messengerLabels[key]}
            </dt>
            <dd className="mt-2 text-[1.75rem] leading-tight font-medium tabular-nums text-ink" data-testid={`clicks-${key}`}>
              {stats.byMessenger[key] ?? 0}
            </dd>
          </div>
        ))}
      </dl>

      {stats.total === 0 ? (
        <div className="crm-panel mt-6 px-5 py-12 text-center text-muted">
          <MousePointer2 aria-hidden="true" className="mx-auto mb-3 h-6 w-6" />
          <p>За выбранный период переходов не было.</p>
        </div>
      ) : (
        <div className="mt-6 grid gap-4 xl:grid-cols-2">
          <section aria-labelledby="by-day" className="crm-panel min-w-0 overflow-hidden xl:col-span-2">
            <div className="p-4 sm:p-5">
              <h2 id="by-day" className="crm-panel-heading">Динамика по дням</h2>
              <p className="mt-1 text-sm text-muted">
                {period.days === null ? "Последние 90 дней · " : ""}Московское время
              </p>
              {peak > 0 ? (
                <>
                  <div aria-hidden="true" className="mt-4 flex h-28 items-end gap-px border-b border-line bg-mist/40 sm:h-36 sm:gap-0.5">
                    {timeSeries.map(({ day, total }) => (
                      <span
                        key={day}
                        className="min-w-0 flex-1 rounded-t-sm bg-bronze-deep"
                        style={{ height: total ? `max(2px, ${(total / peak) * 100}%)` : 0 }}
                      />
                    ))}
                  </div>
                  <div className="mt-2 flex justify-between gap-3 text-xs tabular-nums text-muted">
                    <span>{formatDay(timeSeries[0]!.day)}</span>
                    <span>{formatDay(timeSeries[timeSeries.length - 1]!.day)}</span>
                  </div>
                  <p className="mt-3 text-sm text-muted">Максимум за день <span className="ml-1 font-semibold tabular-nums text-ink">{peak}</span></p>
                </>
              ) : <p className="mt-4 text-sm text-muted">За этот интервал переходов не было.</p>}
            </div>
            {days.length > 0 ? (
              <details className="group border-t border-line">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 text-sm font-medium text-ink hover:bg-mist/50 sm:px-5 [&::-webkit-details-marker]:hidden">
                  Показать данные по дням
                  <ChevronDown aria-hidden="true" className="h-4 w-4 transition-transform group-open:rotate-180" />
                </summary>
                <div className="max-h-[26rem] overflow-auto" tabIndex={0} role="region" aria-label="Таблица переходов по дням">
                  <table className="w-full min-w-[325px] border-collapse text-left text-sm">
                    <thead className="sticky top-0 bg-white">
                      <tr className="border-y border-line text-xs text-muted">
                        <th scope="col" className={thClass}>Дата (МСК)</th>
                        {columns.map((key) => (
                          <th key={key} scope="col" className={`${thClass} text-right`}>{messengerLabels[key]}</th>
                        ))}
                        <th scope="col" className={`${thClass} text-right`}>Всего</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {days.map((row) => (
                        <tr key={row.day}>
                          <th scope="row" className="px-2 py-3 font-normal whitespace-nowrap text-ink sm:px-4">{formatDay(row.day)}</th>
                          {columns.map((key) => <td key={key} className={tdNumClass}>{row.counts[key]}</td>)}
                          <td className={`${tdNumClass} font-medium text-ink`}>{row.total}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            ) : null}
          </section>

          <section aria-labelledby="by-placement" className="crm-panel min-w-0 overflow-hidden">
            <h2 id="by-placement" className="crm-panel-heading border-b border-line p-4 sm:px-5">
              Где нажимали
            </h2>
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Таблица по местам на сайте">
              <table className="w-full min-w-[325px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-line text-[0.8125rem] text-muted">
                    <th scope="col" className={thClass}>Место на сайте</th>
                    {columns.map((key) => (
                      <th key={key} scope="col" className={`${thClass} text-right`}>
                        {messengerLabels[key]}
                      </th>
                    ))}
                    <th scope="col" className={`${thClass} text-right`}>Всего</th>
                  </tr>
                </thead>
                <tbody>
                  {placementRows.map((row) => (
                    <tr key={row.placement} className="border-b border-line last:border-0">
                      <th scope="row" className="px-2 py-3 font-normal text-ink sm:px-4">
                        {placementLabels[row.placement]}
                      </th>
                      {columns.map((key) => (
                        <td key={key} className={tdNumClass}>
                          {row.counts[key]}
                        </td>
                      ))}
                      <td className={`${tdNumClass} font-medium text-ink`}>{row.total}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section aria-labelledby="by-page" className="crm-panel min-w-0 overflow-hidden">
            <h2 id="by-page" className="crm-panel-heading border-b border-line p-4 sm:px-5">
              С каких страниц
            </h2>
            <ol className="divide-y divide-line">
              {stats.topPages.map((row) => (
                <li key={row.path} className="px-4 py-3 sm:px-5">
                  <span className="flex items-center justify-between gap-4 text-[0.9375rem]">
                    <a href={row.path} target="_blank" rel="noopener noreferrer" className="min-w-0 break-all text-ink hover:text-bronze-deep">
                      {row.path}
                    </a>
                    <span className="shrink-0 font-medium tabular-nums text-ink">{row.count}</span>
                  </span>
                  <span aria-hidden="true" className="mt-2 block h-1 overflow-hidden rounded-full bg-mist">
                    <span
                      className="block h-full rounded-full bg-bronze"
                      style={{ width: `${maxPage ? Math.max(2, (row.count / maxPage) * 100) : 0}%` }}
                    />
                  </span>
                </li>
              ))}
            </ol>
            {stats.topPages.length >= 15 ? (
              <p className="border-t border-line px-4 py-3 text-xs text-muted sm:px-5">Показаны 15 страниц с наибольшим числом переходов.</p>
            ) : null}
          </section>

        </div>
      )}
    </div>
  );
}
