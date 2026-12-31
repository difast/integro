import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { ArrowDownWideNarrow, ArrowUpNarrowWide, CheckCircle2, ChevronDown, ChevronRight, ClipboardList, Clock3, Download, Inbox, PhoneMissed, Plus, Search } from "lucide-react";
import { channelLabel, stageLabel } from "@/lib/requests/funnel";
import { requireAdminPage } from "@/lib/admin/auth";
import { describeDbError } from "@/lib/db";
import { formatMoscowDateTime } from "@/lib/requests/csv";
import { filtersToSearch, parseFilters, requestProgress, type RequestFilters } from "@/lib/requests/filters";
import { countRequests, listRequests } from "@/lib/requests/repository";
import { requestStatuses } from "@/lib/requests/statuses";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { buttonClass } from "@/components/ui/Button";
import { logoutEverywhere } from "./actions";

export const metadata: Metadata = { title: "Заявки" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const controlClass =
  "block w-full rounded-[var(--radius-control)] border border-line-strong bg-white px-3.5 py-2.5 text-[0.9375rem] text-ink focus:border-dark focus:outline-none";

async function loadData(filters: RequestFilters) {
  try {
    const [counts, list] = await Promise.all([countRequests(), listRequests(filters)]);
    return { counts, list, failed: false as const };
  } catch (error) {
    console.error("[admin] failed to load requests:", describeDbError(error));
    return { failed: true as const };
  }
}

export default async function AdminRequestsPage({ searchParams }: Props) {
  await requireAdminPage();
  const params = await searchParams;
  const filters = parseFilters(params);
  const data = await loadData(filters);

  if (data.failed) {
    return (
      <div className="container-page mt-10">
        <div role="alert" className="rounded-[var(--radius-card)] border-l-[3px] border-danger bg-white p-6">
          <h1 className="text-[1.25rem]">База данных недоступна</h1>
          <p className="mt-2 text-muted">
            Не удалось получить заявки. Проверьте переменную DATABASE_URL и доступность базы в панели Timeweb, затем
            обновите страницу.
          </p>
        </div>
      </div>
    );
  }

  const { counts, list } = data;
  const countByProgress = (key: keyof typeof requestProgress) =>
    requestProgress[key].stages.reduce((sum, stage) => sum + (counts.byStage[stage] ?? 0), 0);
  const overview = [
    { key: undefined, label: "Всего заявок", count: counts.total, icon: ClipboardList, tone: "bg-[#edf0ff] text-[#3e4eb2]" },
    { key: "new", label: requestProgress.new.label, count: countByProgress("new"), icon: Inbox, tone: "bg-[#e7f1ff] text-[#1f5594]" },
    { key: "work", label: requestProgress.work.label, count: countByProgress("work"), icon: Clock3, tone: "bg-[#fff2dc] text-[#835417]" },
    { key: "no_answer", label: requestProgress.no_answer.label, count: countByProgress("no_answer"), icon: PhoneMissed, tone: "bg-yellow-100 text-yellow-900" },
    { key: "completed", label: requestProgress.completed.label, count: countByProgress("completed"), icon: CheckCircle2, tone: "bg-[#e7f5ed] text-[#286447]" },
  ] as const;
  const exportFiltered = `/api/admin/export${filtersToSearch({ ...filters, page: 1 })}`;
  const hasFilters = Boolean(filters.q || filters.status || filters.direction || filters.review || filters.progress);
  const sortLink = filtersToSearch({ ...filters, page: 1, sort: filters.sort === "new" ? "old" : "new" });

  return (
    <div className="container-page mt-8 lg:mt-10">
      <div className="flex flex-wrap items-start justify-between gap-4 sm:items-center">
        <h1 className="crm-page-title">Заявки</h1>
        <div className="flex flex-wrap items-center gap-2">
          <details className="crm-export relative">
            <summary className={buttonClass("outline", "min-h-11 cursor-pointer bg-white px-3.5 max-sm:gap-1.5 max-sm:px-3 max-sm:text-sm!")}>
              <Download aria-hidden="true" className="h-[17px] w-[17px]" />
              Экспорт
              <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 text-muted" />
            </summary>
            <div className="crm-panel absolute right-0 z-20 mt-2 w-52 p-1.5 max-sm:right-auto max-sm:left-0">
              {hasFilters ? (
                <a href={exportFiltered} className="crm-record-link block rounded-md px-3 py-2 text-sm transition-colors hover:bg-mist">CSV: текущая выборка</a>
              ) : null}
              <a href="/api/admin/export" className="crm-record-link block rounded-md px-3 py-2 text-sm transition-colors hover:bg-mist">CSV: все заявки</a>
            </div>
          </details>
          <Link href="/admin/zayavki/novaya" className={buttonClass("primary", "min-h-11 px-4 max-sm:gap-2 max-sm:px-3 max-sm:text-sm!")}>
            <Plus aria-hidden="true" className="h-4 w-4" />
            Новая заявка
          </Link>
        </div>
      </div>

      <p className="mt-6 text-sm font-medium text-muted">Сводка по этапам</p>
      <nav aria-label="Сводка по этапам заявки" className="mt-2 grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-5">
        {overview.map(({ key, label, count, icon: Icon, tone }) => (
          <Link key={label} href={`/admin${filtersToSearch({ ...filters, page: 1, status: null, review: false, progress: key })}`}
            scroll={false} aria-current={filters.progress === key && !filters.status && !filters.review ? "page" : undefined}
            className="crm-panel flex items-center gap-2.5 px-3 py-3.5 transition-[background-color,box-shadow,transform] hover:bg-mist/50 aria-[current=page]:ring-1 aria-[current=page]:ring-bronze motion-safe:active:scale-[0.98] motion-reduce:transition-none sm:gap-3.5 sm:px-4 sm:py-4">
            <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg sm:h-10 sm:w-10 ${tone}`}>
              <Icon aria-hidden="true" className="h-[17px] w-[17px] sm:h-5 sm:w-5" />
            </span>
            <span className="min-w-0">
              <span className="block text-xs leading-tight text-muted sm:text-sm">{label}</span>
              <strong className="mt-1 block text-xl leading-none font-semibold tabular-nums text-ink sm:text-2xl">{count}</strong>
            </span>
          </Link>
        ))}
      </nav>

      {params.deleted === "1" ? (
        <p role="status" className="mt-6 rounded-[var(--radius-control)] border-l-[3px] border-dark bg-white px-4 py-3 text-ink">
          Заявка удалена.
        </p>
      ) : null}

      <section aria-label="Список заявок" className="crm-panel mt-5">
        {filters.direction ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-bronze-soft/60 px-4 py-3 text-sm text-ink sm:px-5">
            {filters.direction === "none" ? "Заявки без направления плана продаж" : "Заявки одного направления плана продаж"}
            <Link href={`/admin${filtersToSearch({ ...filters, page: 1, direction: null })}`} className="text-link">Снять фильтр</Link>
          </div>
        ) : null}
        <nav aria-label="Фильтр по статусу" className="overflow-x-auto border-b border-line px-3 sm:px-5">
          <ul className="flex min-w-max gap-4">
            <li>
              <Link href={`/admin${filtersToSearch({ ...filters, page: 1, status: null, review: false })}`} aria-current={!filters.status && !filters.review ? "page" : undefined} scroll={false} className="crm-status-tab transition-colors motion-reduce:transition-none">
                Все
              </Link>
            </li>
            <li>
              <Link href={`/admin${filtersToSearch({ ...filters, page: 1, status: null, review: true })}`}
                aria-current={filters.review ? "page" : undefined} scroll={false} className="crm-status-tab transition-colors motion-reduce:transition-none">На проверке</Link>
            </li>
            {requestStatuses.map((status) => (
              <li key={status.value}>
                <Link
                  href={`/admin${filtersToSearch({ ...filters, page: 1, status: status.value, review: false })}`}
                  aria-current={filters.status === status.value ? "page" : undefined}
                  scroll={false} className="crm-status-tab transition-colors motion-reduce:transition-none"
                >
                  {status.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-3 sm:p-4">
          <Form role="search" action="/admin" scroll={false} className="flex min-w-0 flex-1 basis-full flex-wrap gap-2 sm:basis-auto">
            {filters.review && <input type="hidden" name="review" value="1" />}
            {filters.progress && <input type="hidden" name="progress" value={filters.progress} />}
            {filters.status ? <input type="hidden" name="status" value={filters.status} /> : null}
            {filters.direction ? <input type="hidden" name="direction" value={filters.direction} /> : null}
            {filters.sort === "old" ? <input type="hidden" name="sort" value="old" /> : null}
            <label htmlFor="q" className="sr-only">Поиск по имени, телефону или электронной почте</label>
            <div className="relative min-w-35 flex-1 sm:max-w-sm">
              <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted" />
              <input id="q" key={filters.q} name="q" type="search" defaultValue={filters.q} maxLength={100} placeholder="Имя, телефон, email" className={`${controlClass} min-h-11 pl-9!`} />
            </div>
            <button type="submit" className={buttonClass("outline", "min-h-11 px-3.5")}>Найти</button>
            {filters.q ? (
              <Link href={`/admin${filtersToSearch({ ...filters, page: 1, q: "" })}`} className={buttonClass("outline", "min-h-11 px-3.5")}>Сбросить</Link>
            ) : null}
          </Form>
          <div className="flex flex-1 flex-wrap items-center justify-between gap-2 sm:flex-none">
            <span className="text-xs tabular-nums text-muted">Найдено: {list.total}</span>
            <Link href={`/admin${sortLink}`} className={buttonClass("outline", "min-h-10 px-3 text-sm!")}>
              {filters.sort === "new" ? <ArrowDownWideNarrow aria-hidden="true" className="h-4 w-4" /> : <ArrowUpNarrowWide aria-hidden="true" className="h-4 w-4" />}
              {filters.sort === "new" ? "Сначала новые" : "Сначала старые"}
            </Link>
          </div>
        </div>

        {list.items.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <span className="mx-auto mb-3 grid h-11 w-11 place-items-center rounded-xl bg-mist text-dark"><Inbox aria-hidden="true" className="h-5 w-5" /></span>
            <p className="font-medium text-ink">{hasFilters ? "По заданным условиям заявок не найдено." : "Заявок пока нет."}</p>
            {hasFilters ? <Link href="/admin" className="mt-2 inline-block text-sm text-link">Сбросить фильтры</Link> : null}
          </div>
        ) : (
          <>
            {/* Телефон: карточки вместо широкой таблицы. */}
            <ul className="divide-y divide-line xl:hidden" aria-label="Заявки">
              {list.items.map((item) => (
                <li key={item.id}>
                  <Link href={`/admin/zayavki/${item.id}`} className="crm-record-link block px-4 py-3.5 transition-colors hover:bg-mist/55 focus-visible:outline-offset-[-3px] active:bg-mist/80 sm:px-5">
                    <span className="flex items-start justify-between gap-3">
                      <span className="min-w-0 font-medium break-words text-ink">{item.name}</span>
                      <span className="shrink-0 text-[0.75rem] text-muted">{formatMoscowDateTime(item.createdAt)}</span>
                    </span>
                    <span className="mt-1 block text-sm wrap-anywhere text-muted">
                      {item.serviceTitle}
                      {item.phone || item.email ? <> · <span className={item.phone ? "whitespace-nowrap" : "wrap-anywhere"}>{item.phone || item.email}</span></> : item.emailUnavailable ? " · Нет почты" : null}
                    </span>
                    <span className="mt-2 flex flex-wrap items-center gap-1.5">
                      <StatusBadge status={item.status} />
                      {item.reviewReasons.length > 0 && !item.reviewCompletedAt && <span className="ml-1 rounded-full bg-amber-100 px-2 py-1 text-xs font-medium text-amber-950">На проверке</span>}
                      <span className="rounded-full border border-line-strong px-2 py-0.5 text-[0.75rem] text-ink">{stageLabel(item.stage)}</span>
                      {item.channel !== "site" ? <span className="rounded-full border border-line-strong px-2 py-0.5 text-[0.75rem] text-muted">{channelLabel(item.channel)}</span> : null}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            {/* relative: скрытые подписи (sr-only) позиционируются внутри прокручиваемой области. */}
            <div className="relative hidden overflow-x-auto xl:block">
              <table className="w-full min-w-[850px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-line bg-mist/55 text-xs text-muted">
                    <th scope="col" aria-sort={filters.sort === "new" ? "descending" : "ascending"} className="px-4 py-3 font-medium">Дата</th>
                    <th scope="col" className="px-5 py-3 font-medium">Клиент</th>
                    <th scope="col" className="px-5 py-3 font-medium">Контакты</th>
                    <th scope="col" className="px-5 py-3 font-medium">Услуга</th>
                    <th scope="col" className="px-4 py-3 font-medium">Этап и статус</th>
                    <th scope="col" className="px-5 py-3 font-medium">
                      <span className="sr-only">Действие</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {list.items.map((item) => (
                    <tr key={item.id} className="crm-record-link border-b border-line last:border-0 transition-colors hover:bg-mist/50 focus-within:bg-mist/70">
                      <td className="px-5 py-3.5 whitespace-nowrap text-muted">{formatMoscowDateTime(item.createdAt)}</td>
                      <td className="max-w-56 px-4 py-3.5 font-semibold break-words text-ink">
                        {item.name}
                        <span className="mt-1 block text-xs font-normal text-muted">{channelLabel(item.channel)}</span>
                      </td>
                      <td className="min-w-40 max-w-48 px-4 py-3.5">
                      {item.phone ? (
                        <span className="block max-w-44 truncate" title={item.phone}>{item.phone}</span>
                      ) : (
                        <span className="wrap-anywhere">{item.email || (item.emailUnavailable ? "Нет почты" : "—")}</span>
                      )}
                    </td>
                      <td className="px-5 py-3.5">{item.serviceTitle}</td>
                      <td className="px-4 py-3.5">
                        <StatusBadge status={item.status} />
                        {item.reviewReasons.length > 0 && !item.reviewCompletedAt && <span className="ml-1 rounded-full bg-amber-100 px-2 py-1 text-xs font-medium text-amber-950">На проверке</span>}
                        <span className="mt-1 block text-xs text-muted">{stageLabel(item.stage)}</span>
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <Link
                          href={`/admin/zayavki/${item.id}`}
                          className="crm-record-link inline-flex items-center gap-1 rounded-lg bg-bronze-soft px-2.5 py-2 text-sm font-medium text-dark transition-colors hover:bg-mist-deep"
                        >
                          Открыть
                          <ChevronRight aria-hidden="true" className="h-4 w-4" />
                          <span className="sr-only">заявку: {item.name}</span>
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {list.pageCount > 1 ? (
        <nav aria-label="Страницы" className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
          <span className="text-muted">
            Страница {filters.page} из {list.pageCount} · найдено {list.total}
          </span>
          <span className="flex gap-2">
            {filters.page > 1 ? (
              <Link href={`/admin${filtersToSearch({ ...filters, page: filters.page - 1 })}`} className={buttonClass("outline", "min-h-10 bg-white px-4")}>
                Назад
              </Link>
            ) : null}
            {filters.page < list.pageCount ? (
              <Link href={`/admin${filtersToSearch({ ...filters, page: filters.page + 1 })}`} className={buttonClass("outline", "min-h-10 bg-white px-4")}>
                Далее
              </Link>
            ) : null}
          </span>
        </nav>
      ) : null}

      <form action={logoutEverywhere} className="mt-12 border-t border-line pt-6">
        <button type="submit" className="text-[0.875rem] text-muted underline decoration-line-strong underline-offset-4 hover:text-ink">
          Завершить все мои сессии
        </button>
        <span className="ml-2 text-[0.8125rem] text-muted">— например, после смены пароля или входа с чужого устройства.</span>
      </form>
    </div>
  );
}
