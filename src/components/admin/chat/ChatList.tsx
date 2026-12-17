import Link from "next/link";
import { ChevronRight, FileText, MessageCircle, Search, Settings } from "lucide-react";
import { describeDbError } from "@/lib/db";
import { chatDialogFilters, chatFiltersToSearch, chatPeriods, parseChatFilters, type ChatFilters } from "@/lib/chat/filters";
import { getAdapter } from "@/lib/chat/registry";
import { countChatNeedsReply, listChatClients } from "@/lib/chat/repository";
import { channelLabels, channels, chatDisplayName, type Channel } from "@/lib/chat/types";
import { formatMoscowDateTime } from "@/lib/requests/csv";
import { isVisitorOnline } from "@/lib/webchat/presence";
import { getMessengerClickSummary } from "@/lib/stats/repository";
import { AutoRefresh } from "@/components/admin/chat/AutoRefresh";
import { WhatsAppPanel } from "@/components/admin/chat/WhatsAppPanel";
import { ChannelBadge, DialogBadges } from "@/components/admin/chat/badges";
import { buttonClass } from "@/components/ui/Button";

type Params = Record<string, string | string[] | undefined>;

const controlClass =
  "block w-full rounded-[var(--radius-control)] border border-line-strong bg-white px-3.5 py-2.5 text-[0.9375rem] text-ink focus:border-dark focus:outline-none";
const chip =
  "inline-flex min-h-10 items-center gap-2 rounded-full border border-line-strong bg-white px-4 text-[0.875rem] font-medium text-ink aria-[current=page]:border-dark aria-[current=page]:bg-dark aria-[current=page]:text-white";

async function load(filters: ChatFilters) {
  try {
    const [list, needsReply] = await Promise.all([listChatClients(filters), countChatNeedsReply()]);
    return { list, needsReply, failed: false as const };
  } catch (error) {
    console.error("[admin] failed to load chat dialogs:", describeDbError(error));
    return { failed: true as const };
  }
}

async function loadWhatsApp() {
  try {
    return await getMessengerClickSummary("whatsapp");
  } catch (error) {
    console.error("[admin] failed to load whatsapp clicks:", describeDbError(error));
    return null;
  }
}

/**
 * Список диалогов — общий для раздела «Обращения» (все каналы) и раздела «Веб-чат» (только канал web).
 * basePath — адрес раздела для ссылок фильтров и страниц.
 */
export async function ChatList({ params, basePath, fixedChannel }: { params: Params; basePath: string; fixedChannel?: Channel }) {
  // Старые ссылки с channel=whatsapp продолжают открывать статистику.
  const showingWhatsApp = !fixedChannel && (params.view === "whatsapp" || params.channel === "whatsapp");
  const filters = { ...parseChatFilters(params), ...(fixedChannel ? { channel: fixedChannel } : {}) };
  // В разделе одного канала канал не пишется в адрес ссылок.
  const href = (f: Partial<ChatFilters>) => `${basePath}${chatFiltersToSearch(fixedChannel ? { ...f, channel: "" } : f)}`;
  const web = fixedChannel === "web";
  const [data, whatsapp] = await Promise.all([
    showingWhatsApp ? null : load(filters),
    showingWhatsApp ? loadWhatsApp() : undefined,
  ]);
  const inboxSearch = chatFiltersToSearch(filters);
  const whatsAppHref = `${basePath}${inboxSearch}${inboxSearch ? "&" : "?"}view=whatsapp`;
  const disabled = channels.filter((channel) => !getAdapter(channel).isEnabled()).map((channel) => channelLabels[channel]);

  if (data?.failed) {
    return (
      <div className="container-page mt-10">
        <div role="alert" className="rounded-[var(--radius-card)] border-l-[3px] border-danger bg-white p-6">
          <h1 className="text-[1.25rem]">База данных недоступна</h1>
          <p className="mt-2 text-muted">Не удалось получить обращения. Обновите страницу позже.</p>
        </div>
      </div>
    );
  }
  const list = data?.list ?? { items: [], total: 0, pageCount: 1 };
  const needsReply = data?.needsReply;
  const selectedNeedsReply = !filters.q && !filters.period ? (filters.channel ? needsReply?.[filters.channel] : needsReply?.total) : undefined;
  const hasFilters = Boolean(filters.q || filters.filter || filters.period || (!fixedChannel && filters.channel));

  return (
    <div className="container-page mt-8 lg:mt-10">
      <AutoRefresh intervalMs={web ? 5_000 : 20_000} />
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="crm-page-title">{web ? "Веб-чат" : showingWhatsApp ? "Переходы в WhatsApp" : "Обращения"}</h1>
          {web ? (
            <p className="mt-2 max-w-2xl text-muted">
              Диалоги с посетителями сайта. В переписке виден автор каждого ответа.
            </p>
          ) : null}
        </div>
        {web ? (
          <Link
            href={href({ filter: "needs_reply" })}
            className="crm-panel flex min-h-11 w-fit items-center gap-3 px-4 py-2 text-sm font-medium text-ink hover:bg-bronze-soft focus-visible:outline-offset-2"
          >
            <span className="rounded-full bg-bronze-soft px-2.5 py-0.5 font-semibold tabular-nums text-ink">{needsReply?.web ?? 0}</span>
            Очередь ответов
            <ChevronRight aria-hidden="true" className="h-4 w-4 text-muted" />
          </Link>
        ) : (
          <div className="flex flex-wrap gap-2">
            {showingWhatsApp ? (
              <Link href={href(filters)} className={buttonClass("outline", "min-h-11 bg-white px-4")}>
                К обращениям
              </Link>
            ) : (
              <Link href={whatsAppHref} className={buttonClass("outline", "min-h-11 bg-white px-4")}>
                <MessageCircle aria-hidden="true" className="h-4 w-4" />
                Клики WhatsApp
              </Link>
            )}
            <Link href="/admin/obrashcheniya/nastroyki" className={buttonClass("outline", "min-h-11 bg-white px-4")}>
              <Settings aria-hidden="true" className="h-4 w-4" />
              Настройки каналов
            </Link>
          </div>
        )}
      </div>

      {disabled.length > 0 && !fixedChannel && !showingWhatsApp ? (
        <p role="status" className="mt-6 rounded-[var(--radius-control)] border-l-[3px] border-bronze bg-white px-4 py-3 text-ink">
          Новые обращения пока не поступают из этих каналов: {disabled.join(", ")}.
        </p>
      ) : null}
      {params.deleted === "1" ? (
        <p role="status" className="mt-6 rounded-[var(--radius-control)] border-l-[3px] border-dark bg-white px-4 py-3 text-ink">
          Карточка клиента и переписка удалены.
        </p>
      ) : null}

      {fixedChannel || showingWhatsApp ? null : (
        <nav aria-label="Фильтр по каналу" className="mt-6">
          <ul className="flex flex-wrap gap-2">
            {(["", ...channels] as const).map((channel) => (
              <li key={channel || "all"}>
                <Link
                  href={href({ ...filters, page: 1, channel })}
                  aria-current={filters.channel === channel ? "page" : undefined}
                  className={chip}
                >
                  {channel ? channelLabels[channel] : "Все каналы"}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}

      {showingWhatsApp ? (
        whatsapp ? (
          <WhatsAppPanel summary={whatsapp} />
        ) : (
          <p role="alert" className="mt-6 rounded-[var(--radius-card)] border-l-[3px] border-danger bg-white px-5 py-4 text-ink">
            Не удалось получить статистику нажатий. Обновите страницу позже.
          </p>
        )
      ) : (
      <>
        <div className={web ? "crm-panel mt-6 px-4 pb-4 sm:px-5" : "crm-panel mt-4 p-3 sm:p-4"}>
          <nav aria-label="Фильтр по статусу" className={web ? "border-b border-line" : "border-b border-line pb-3"}>
            <ul className={web ? "flex flex-wrap gap-x-4 sm:gap-x-6" : "flex flex-wrap gap-2"}>
              {chatDialogFilters.map((item) => (
                <li key={item.value || "all"}>
                  <Link
                    href={href({ ...filters, page: 1, filter: item.value })}
                    aria-current={filters.filter === item.value ? "page" : undefined}
                    className={web ? "crm-status-tab" : chip}
                  >
                    {item.label}
                    {!web && item.value === "needs_reply" && selectedNeedsReply ? <span className="tabular-nums opacity-75" aria-label={`Диалогов ждут ответа: ${selectedNeedsReply}`}>{selectedNeedsReply}</span> : null}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          <form key={`${filters.q}:${filters.period}`} role="search" action={basePath} method="get" className={web ? "mt-4 grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(8rem,12rem)_auto]" : "mt-4 flex flex-col gap-3 lg:flex-row"}>
            {filters.filter ? <input type="hidden" name="filter" value={filters.filter} /> : null}
            {filters.channel && !fixedChannel ? <input type="hidden" name="channel" value={filters.channel} /> : null}
            <label htmlFor="q" className={web ? "min-w-0 text-sm font-medium text-ink" : "contents"}>
              <span className={web ? "mb-1.5 block" : "sr-only"}>
                {web ? "Поиск по диалогам" : "Поиск по имени, username, идентификатору пользователя, телефону или тексту сообщений"}
              </span>
              <input
                id="q"
                name="q"
                type="search"
                defaultValue={filters.q}
                maxLength={100}
                placeholder={web ? "Имя, телефон, ID или сообщение" : "Имя, телефон или текст сообщения"}
                className={`${controlClass} min-h-11 min-w-0 ${web ? "" : "lg:max-w-md"}`}
              />
            </label>
            <label htmlFor="period" className={web ? "min-w-0 text-sm font-medium text-ink" : "contents"}>
              <span className={web ? "mb-1.5 block" : "sr-only"}>{web ? "Активность" : "Период последней активности"}</span>
              <select id="period" name="period" defaultValue={filters.period} className={`${controlClass} min-h-11 ${web ? "" : "lg:max-w-[12rem]"}`}>
                {chatPeriods.map((period) => (
                  <option key={period.value || "all"} value={period.value}>
                    {period.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex gap-2">
              <button type="submit" className={buttonClass("primary", "min-h-11 px-5")}>
                <Search aria-hidden="true" className="h-4 w-4" />
                Найти
              </button>
              {(web ? filters.q || filters.period : hasFilters) ? (
                <Link href={web ? href({ filter: filters.filter, channel: filters.channel }) : basePath} className={buttonClass("outline", "min-h-11 bg-white px-4")}>
                  {web ? "Сбросить" : "Сбросить фильтры"}
                </Link>
              ) : null}
            </div>
          </form>
        </div>

        <section aria-label="Список диалогов" className="mt-6 overflow-hidden crm-panel">
          {web ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 sm:px-5">
              <h2 className="crm-panel-heading">Диалоги</h2>
              <span className="text-sm text-muted">Найдено: <span className="font-medium tabular-nums text-ink">{list.total}</span></span>
            </div>
          ) : <p className="border-b border-line px-4 py-3 text-sm text-muted sm:px-5">Найдено: <span className="font-medium tabular-nums text-ink">{list.total}</span></p>}
          {list.items.length === 0 ? (
            <p className="px-6 py-12 text-center text-muted">
              {filters.q || filters.filter || filters.period || (filters.channel && !fixedChannel)
                ? "По заданным условиям обращений не найдено."
                : web
                  ? "Посетители сайта ещё не писали в онлайн-чат."
                  : "Обращений из мессенджеров пока нет."}
            </p>
          ) : (
            <ul className="divide-y divide-line">
              {list.items.map((item) => {
                const isWeb = item.channel === "web";
                const name = chatDisplayName(item) || (isWeb ? `Посетитель сайта № ${item.externalUserId}` : "Без имени");
                const online = isWeb && isVisitorOnline(item.visitorActiveAt);
                return (
                  <li key={item.id}>
                    <Link
                      href={`/admin/obrashcheniya/${item.id}${web ? "" : `?${new URLSearchParams({ inbox: inboxSearch })}`}`}
                      className={`flex gap-2 px-4 py-4 transition-colors hover:bg-mist/50 focus-visible:outline-offset-[-3px] sm:gap-4 sm:px-5 ${web && item.status === "open" && item.needsReply ? "border-l-[3px] border-l-bronze bg-bronze-soft/30" : web ? "border-l-[3px] border-l-transparent" : ""}`}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span className="font-medium wrap-anywhere text-ink">{name}</span>
                          {item.username && name !== `@${item.username}` ? <span className="text-[0.8125rem] text-muted">@{item.username}</span> : null}
                          {!web ? (
                            <span className="text-[0.8125rem] text-muted">{isWeb ? "гость" : `ID ${item.externalUserId}`}</span>
                          ) : null}
                          {item.unreadCount > 0 ? (
                            <span className={web ? "inline-flex min-w-6 items-center justify-center rounded-full bg-bronze-deep px-1.5 py-0.5 text-[0.75rem] font-semibold text-white" : "inline-flex min-w-6 items-center justify-center rounded-full bg-bronze-soft px-1.5 py-0.5 text-[0.75rem] font-semibold text-dark"} aria-label={`Непрочитанных сообщений: ${item.unreadCount}`} title="Непрочитанные сообщения">
                              {item.unreadCount}
                            </span>
                          ) : null}
                          {online ? <span className="text-[0.8125rem] font-medium text-success">● в чате</span> : null}
                          {item.requestCount > 0 ? (
                            <span className="inline-flex items-center gap-1 text-[0.8125rem] text-ink">
                              <FileText aria-hidden="true" className="h-3.5 w-3.5" />
                              Заявок: {item.requestCount}
                            </span>
                          ) : null}
                        </span>
                        <span className="mt-1 block truncate text-[0.9375rem] text-muted">
                          {item.lastMessageDirection === "out" ? "Ответ: " : !web && item.lastMessageDirection === "in" ? "Клиент: " : ""}
                          {item.lastMessagePreview ?? "—"}
                        </span>
                        <span className="mt-2 flex flex-wrap gap-1.5">
                          {web ? null : <ChannelBadge channel={item.channel} />}
                          <DialogBadges status={item.status} mode={item.mode} needsReply={item.needsReply} botBlocked={item.botBlocked} showMode={!isWeb} />
                        </span>
                      </span>
                      <span className="flex max-w-24 shrink-0 flex-col items-end justify-between gap-2 text-right text-xs tabular-nums text-muted sm:max-w-none sm:whitespace-nowrap">
                        {formatMoscowDateTime(web ? item.lastSeenAt : item.lastMessageAt ?? item.lastSeenAt)}
                        <ChevronRight aria-hidden="true" className="h-4 w-4" />
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {list.pageCount > 1 ? (
          <nav aria-label="Страницы" className="mt-6 flex items-center justify-between gap-4 text-[0.9375rem]">
            <span className="text-muted">
              Страница {filters.page} из {list.pageCount}
            </span>
            <span className="flex gap-2">
              {filters.page > 1 ? (
                <Link href={href({ ...filters, page: filters.page - 1 })} className={buttonClass("outline", "min-h-10 bg-white px-4")}>
                  Назад
                </Link>
              ) : null}
              {filters.page < list.pageCount ? (
                <Link href={href({ ...filters, page: filters.page + 1 })} className={buttonClass("outline", "min-h-10 bg-white px-4")}>
                  Далее
                </Link>
              ) : null}
            </span>
          </nav>
        ) : null}
      </>
      )}
    </div>
  );
}
