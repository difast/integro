import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ListChecks, Search } from "lucide-react";
import { requireAdminPage } from "@/lib/admin/auth";
import { describeDbError } from "@/lib/db";
import { JOURNAL_PAGE, listJournal, type JournalFilters, type JournalRow } from "@/lib/ops/dashboard";
import { monitorChannelLabels, monitorOperationLabels } from "@/lib/ops/monitor";
import { formatMoscowDateTime } from "@/lib/requests/csv";
import { buttonClass } from "@/components/ui/Button";

export const metadata: Metadata = { title: "Журнал ошибок" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const results: Record<string, string> = { error: "Ошибка", failed: "Не выполнено", retry: "Повтор", duplicate: "Дубль", ok: "Успешно" };
const control = "mt-1.5 block min-h-11 w-full min-w-0 rounded-[var(--radius-control)] border border-line-strong bg-white px-3 py-2.5 text-[0.9375rem] text-ink focus:border-dark focus:outline-none";

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

export default async function JournalPage({ searchParams }: Props) {
  await requireAdminPage();
  const p = await searchParams;
  const filters: JournalFilters = {
    channel: Object.hasOwn(monitorChannelLabels, one(p.channel)) ? one(p.channel) : "",
    result: Object.hasOwn(results, one(p.result)) ? one(p.result) : "",
    operation: Object.hasOwn(monitorOperationLabels, one(p.operation)) ? one(p.operation) : "",
    days: [1, 7, 30, 90, 180].includes(Number(p.days)) ? Number(p.days) : 7,
    page: Math.max(1, Math.min(1000, Math.trunc(Number(p.page)) || 1)),
    q: one(p.q).trim().slice(0, 100),
  };
  let data: { items: JournalRow[]; total: number } | null = null;
  try {
    data = await listJournal(filters);
  } catch (error) {
    console.error("[admin] journal failed:", describeDbError(error));
  }
  const qs = (page: number) => {
    const s = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...filters, page })) if (v && !(k === "page" && v === 1)) s.set(k, String(v));
    return `?${s.toString()}`;
  };

  return (
    <div className="container-page mt-8 lg:mt-10">
      <Link href="/admin/sistema" className="inline-flex items-center gap-2 text-[0.9375rem] font-medium text-ink hover:text-bronze-deep">
        <ArrowLeft aria-hidden="true" className="h-4 w-4" />
        Система и интеграции
      </Link>
      <h1 className="crm-page-title mt-5">Журнал ошибок</h1>
      <p className="mt-2 text-muted">Результаты операций, ошибки, повторы и отсечённые дубли.</p>

      <form key={qs(1)} method="get" role="search" className="crm-panel mt-6 grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-4">
        <label className="min-w-0 text-sm font-medium text-ink">
          Канал
          <select name="channel" defaultValue={filters.channel} className={control}>
            <option value="">Все</option>
            {Object.entries(monitorChannelLabels).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0 text-sm font-medium text-ink">
          Операция
          <select name="operation" defaultValue={filters.operation} className={control}>
            <option value="">Все</option>
            {Object.entries(monitorOperationLabels).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0 text-sm font-medium text-ink">
          Результат
          <select name="result" defaultValue={filters.result} className={control}>
            <option value="">Все</option>
            {Object.entries(results).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0 text-sm font-medium text-ink">
          Период
          <select name="days" defaultValue={String(filters.days)} className={control}>
            {[1, 7, 30, 90, 180].map((d) => (
              <option key={d} value={d}>
                {d === 1 ? "Сутки" : `${d} дней`}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0 text-sm font-medium text-ink xl:col-span-2">
          Поиск по тексту
          <input name="q" type="search" defaultValue={filters.q} maxLength={100} className={control} />
        </label>
        <div className="flex flex-wrap items-end gap-2 xl:col-span-2">
          <button type="submit" className={buttonClass("primary", "min-h-11 px-5")}>
            <Search aria-hidden="true" className="h-4 w-4" />
            Показать
          </button>
          {filters.channel || filters.operation || filters.result || filters.q || filters.days !== 7 ? (
            <Link href="/admin/sistema/zhurnal" className={buttonClass("outline", "min-h-11 bg-white px-4")}>Сбросить</Link>
          ) : null}
        </div>
      </form>

      {!data ? (
        <p role="alert" className="crm-panel mt-5 border-l-[3px] border-l-danger px-5 py-4">База данных недоступна.</p>
      ) : (
        <section aria-labelledby="journal-results" className="crm-panel mt-5 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 sm:px-5">
            <h2 id="journal-results" className="crm-panel-heading">Операции</h2>
            <span className="text-sm text-muted">Найдено: <span className="font-medium tabular-nums text-ink">{data.total}</span></span>
          </div>
          {data.items.length === 0 ? (
            <div className="px-5 py-10 text-center text-muted">
              <ListChecks aria-hidden="true" className="mx-auto mb-3 h-6 w-6" />
              <p>За выбранный период и по заданным фильтрам записей нет.</p>
            </div>
          ) : (
            <ul className="divide-y divide-line" aria-label="Записи журнала">
              {data.items.map((row) => {
                const failed = row.result === "error" || row.result === "failed";
                return (
                  <li key={row.id} className={`grid gap-2 border-l-[3px] px-4 py-3.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-4 sm:px-5 ${failed ? "border-l-danger bg-danger/5" : "border-l-transparent"}`}>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <span className="font-medium text-ink">{monitorOperationLabels[row.operation] ?? row.operation}</span>
                        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${failed ? "bg-danger/10 text-danger" : "bg-mist text-ink"}`}>{results[row.result] ?? row.result}</span>
                      </div>
                      <p className="mt-1 text-xs wrap-anywhere text-muted">
                        {monitorChannelLabels[row.channel as keyof typeof monitorChannelLabels] ?? row.channel}
                        {row.ref ? ` · ${row.ref}` : ""}
                      </p>
                      {row.message ? <p className="mt-1.5 text-sm wrap-anywhere text-ink">{row.message}</p> : null}
                    </div>
                    <time dateTime={row.createdAt.toISOString()} className="text-xs tabular-nums text-muted">{formatMoscowDateTime(row.createdAt)} МСК</time>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
      {data && data.total > JOURNAL_PAGE ? (
        <nav aria-label="Страницы" className="mt-6 flex items-center justify-between gap-4 text-[0.9375rem]">
          <span className="text-muted">
            Страница {filters.page} из {Math.ceil(data.total / JOURNAL_PAGE)}
          </span>
          <span className="flex gap-2">
            {filters.page > 1 ? (
              <Link href={`/admin/sistema/zhurnal${qs(filters.page - 1)}`} className={buttonClass("outline", "min-h-10 bg-white px-4")}>
                Назад
              </Link>
            ) : null}
            {filters.page * JOURNAL_PAGE < data.total ? (
              <Link href={`/admin/sistema/zhurnal${qs(filters.page + 1)}`} className={buttonClass("outline", "min-h-10 bg-white px-4")}>
                Далее
              </Link>
            ) : null}
          </span>
        </nav>
      ) : null}
    </div>
  );
}
