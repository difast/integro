import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Bell, Settings } from "lucide-react";
import { requireAdminPage } from "@/lib/admin/auth";
import { describeDbError } from "@/lib/db";
import { notificationTypeLabels } from "@/lib/notifications/texts";
import { listNotifications, NOTIFICATIONS_PAGE, type NotificationRecord } from "@/lib/notifications/service";
import { formatMoscowDateTime } from "@/lib/requests/csv";
import { AutoRefresh } from "@/components/admin/chat/AutoRefresh";
import { MarkReadButton } from "@/components/admin/notifications/SettingsForms";
import { buttonClass } from "@/components/ui/Button";

export const metadata: Metadata = { title: "Уведомления" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const channelNames: Record<string, string> = { max: "MAX", telegram: "Telegram", avito: "Авито", web: "Веб-чат", site: "Сайт", sales: "Отдел продаж", system: "Система", backup: "Резервная копия" };

function search(params: { type?: string; status?: string; page?: number }) {
  const q = new URLSearchParams();
  if (params.type) q.set("type", params.type);
  if (params.status) q.set("status", params.status);
  if (params.page && params.page > 1) q.set("page", String(params.page));
  const s = q.toString();
  return s ? `?${s}` : "";
}

export default async function NotificationsPage({ searchParams }: Props) {
  await requireAdminPage();
  const params = await searchParams;
  const type = typeof params.type === "string" && Object.hasOwn(notificationTypeLabels, params.type) ? params.type : "";
  const status = params.status === "unread" || params.status === "read" ? params.status : "";
  const page = Math.max(1, Math.min(1000, Math.trunc(Number(params.page)) || 1));

  let data: { items: NotificationRecord[]; total: number } | null = null;
  try {
    data = await listNotifications({ type, status, page });
  } catch (error) {
    console.error("[admin] notifications list failed:", describeDbError(error));
  }

  return (
    <div className="container-page mt-8 lg:mt-10">
      <AutoRefresh intervalMs={20_000} />
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="crm-page-title">Уведомления</h1>
        <Link href="/admin/uvedomleniya/nastroyki" className={buttonClass("outline", "min-h-11 bg-white px-4")}>
          <Settings aria-hidden="true" className="h-4 w-4" />
          Настройки
        </Link>
      </header>

      <section aria-label="Лента уведомлений" className="crm-panel mt-6 overflow-hidden">
        <div className="border-b border-line px-4 sm:px-6">
          <nav aria-label="Статус">
            <ul className="flex flex-wrap gap-x-4 sm:gap-x-6">
              {[
                ["", "Все"],
                ["unread", "Непрочитанные"],
                ["read", "Прочитанные"],
              ].map(([value, label]) => (
                <li key={value || "all"}>
                  <Link href={`/admin/uvedomleniya${search({ type, status: value })}`} aria-current={status === value ? "page" : undefined} className="crm-status-tab">
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line bg-mist/40 px-4 py-3 sm:px-6">
          <form action="/admin/uvedomleniya" method="get" className="flex min-w-0 max-w-full flex-wrap items-end gap-2">
            {status ? <input type="hidden" name="status" value={status} /> : null}
            <label className="min-w-0 max-w-full text-sm font-medium text-ink">
              Тип события
              <select name="type" key={type} defaultValue={type} className="mt-1 block min-h-10 w-full max-w-[17rem] rounded-[var(--radius-control)] border border-line-strong bg-white px-3 text-sm font-normal text-ink">
                <option value="">Все типы</option>
                {Object.entries(notificationTypeLabels).map(([value, label]) => (
                  <option value={value} key={value}>{label}</option>
                ))}
              </select>
            </label>
            <button type="submit" className={buttonClass("outline", "min-h-10 bg-white px-3")}>Применить</button>
          </form>
          {data ? <MarkReadButton id="all" label="Отметить все прочитанными" /> : null}
        </div>

        {!data ? (
          <p role="alert" className="border-l-[3px] border-danger px-5 py-4 text-ink">
            База данных недоступна. Обновите страницу позже.
          </p>
        ) : data.items.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <Bell aria-hidden="true" className="mx-auto mb-3 h-6 w-6 text-muted" />
            <p className="font-medium text-ink">{status === "unread" && !type ? "Непрочитанных уведомлений нет." : "Уведомлений нет."}</p>
            {type || status ? (
              <Link href="/admin/uvedomleniya" className="mt-2 inline-block text-sm text-link">Показать все уведомления</Link>
            ) : null}
          </div>
        ) : (
          <>
            <p className="border-b border-line px-4 py-2.5 text-sm text-muted sm:px-6">
              Найдено: <span className="font-medium tabular-nums text-ink">{data.total}</span>
            </p>
            <ul className="divide-y divide-line" aria-label="Список уведомлений">
              {data.items.map((item) => (
                <li key={item.id} className={`grid gap-2 border-l-[3px] px-4 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-5 sm:px-6 ${item.readAt ? "border-l-transparent" : "border-l-bronze bg-bronze-soft/40"}`}>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted">
                      <span className="font-medium text-ink">{notificationTypeLabels[item.type]}</span>
                      <span>{channelNames[item.channel] ?? item.channel}</span>
                      {item.readAt ? null : <span className="rounded-full bg-bronze-soft px-2 py-0.5 font-medium text-ink">Новое</span>}
                    </div>
                    <h2 className="mt-1.5 text-base font-medium wrap-anywhere text-ink">
                      {item.link ? (
                        <Link href={item.link} className="text-link">
                          {item.title} <ArrowRight aria-hidden="true" className="inline h-3.5 w-3.5" />
                        </Link>
                      ) : item.title}
                    </h2>
                    {item.body ? <p className="mt-1 text-sm wrap-anywhere text-muted">{item.body}</p> : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 sm:flex-col sm:items-end sm:justify-center">
                    <time dateTime={item.createdAt.toISOString()} className="text-xs tabular-nums text-muted">{formatMoscowDateTime(item.createdAt)}</time>
                    {item.readAt ? null : <MarkReadButton id={item.id} label="Отметить прочитанным" />}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      {data && data.total > NOTIFICATIONS_PAGE ? (
        <nav aria-label="Страницы" className="mt-6 flex items-center justify-between gap-4 text-[0.9375rem]">
          <span className="text-muted">
            Страница {page} из {Math.ceil(data.total / NOTIFICATIONS_PAGE)}
          </span>
          <span className="flex gap-2">
            {page > 1 ? (
              <Link href={`/admin/uvedomleniya${search({ type, status, page: page - 1 })}`} className={buttonClass("outline", "min-h-10 bg-white px-4")}>
                Назад
              </Link>
            ) : null}
            {page * NOTIFICATIONS_PAGE < data.total ? (
              <Link href={`/admin/uvedomleniya${search({ type, status, page: page + 1 })}`} className={buttonClass("outline", "min-h-10 bg-white px-4")}>
                Далее
              </Link>
            ) : null}
          </span>
        </nav>
      ) : null}
    </div>
  );
}
