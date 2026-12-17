import { channels, isChannel, type Channel } from "./types";

/** Фильтры списка обращений из мессенджеров (разбор параметров адреса и построение условия SQL). */

/** Максимальная длина текста сообщения (MAX — 4000, Telegram — 4096: берётся меньшее). */
export const REPLY_MAX_LENGTH = 4000;

export const CHAT_PAGE_SIZE = 30;

export const chatDialogFilters = [
  { value: "", label: "Все" },
  { value: "new", label: "Новые" },
  { value: "needs_reply", label: "Ждут ответа" },
  { value: "waiting_client", label: "Ждут клиента" },
  { value: "open", label: "В работе" },
  { value: "closed", label: "Закрытые" },
] as const;
export type ChatDialogFilter = (typeof chatDialogFilters)[number]["value"];

export const chatPeriods = [
  { value: "", label: "За всё время", days: null },
  { value: "1", label: "Сутки", days: 1 },
  { value: "7", label: "7 дней", days: 7 },
  { value: "30", label: "30 дней", days: 30 },
] as const;

export type ChatFilters = {
  q: string;
  filter: ChatDialogFilter;
  period: (typeof chatPeriods)[number]["value"];
  channel: Channel | "";
  page: number;
};

export const channelFilterValues = ["", ...channels] as const;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";

export function parseChatFilters(params: Record<string, string | string[] | undefined>): ChatFilters {
  const filterValue = first(params.filter);
  const periodValue = first(params.period);
  const channelValue = first(params.channel);
  const page = Number.parseInt(first(params.page), 10);
  return {
    q: first(params.q).trim().slice(0, 100),
    filter: chatDialogFilters.find((f) => f.value === filterValue)?.value ?? "",
    period: chatPeriods.find((p) => p.value === periodValue)?.value ?? "",
    channel: isChannel(channelValue) ? channelValue : "",
    page: Number.isFinite(page) && page > 0 && page < 10_000 ? page : 1,
  };
}

export function chatFiltersToSearch(filters: Partial<ChatFilters>): string {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.filter) params.set("filter", filters.filter);
  if (filters.period) params.set("period", filters.period);
  if (filters.channel) params.set("channel", filters.channel);
  if (filters.page && filters.page > 1) params.set("page", String(filters.page));
  const query = params.toString();
  return query ? `?${query}` : "";
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** Условие WHERE для таблицы chat_clients (псевдоним c). Значения — только через параметры. */
export function buildChatWhere(filters: ChatFilters): { sql: string; params: unknown[] } {
  const parts: string[] = [];
  const params: unknown[] = [];
  const add = (value: unknown) => {
    params.push(value);
    return `$${params.length}`;
  };

  // Новые: открытые диалоги, на которые оператор ещё ни разу не отвечал.
  if (filters.filter === "new")
    parts.push("c.status = 'open' AND NOT EXISTS (SELECT 1 FROM chat_messages m WHERE m.client_id = c.id AND m.author = 'operator')");
  if (filters.filter === "needs_reply") parts.push("c.needs_reply AND c.status = 'open'");
  // Ждут клиента: открытые, ответ не требуется, последнее сообщение — исходящее.
  if (filters.filter === "waiting_client") parts.push("c.status = 'open' AND NOT c.needs_reply AND c.last_message_direction = 'out'");
  if (filters.filter === "open") parts.push("c.status = 'open'");
  if (filters.filter === "closed") parts.push("c.status = 'closed'");
  if (filters.channel) parts.push(`c.channel = ${add(filters.channel)}`);

  const period = chatPeriods.find((p) => p.value === filters.period);
  if (period?.days) parts.push(`c.last_seen_at >= now() - make_interval(days => ${add(period.days)})`);

  if (filters.q) {
    const like = add(`%${escapeLike(filters.q.toLowerCase())}%`);
    const or = [
      `lower(c.first_name || ' ' || c.last_name) LIKE ${like}`,
      `lower(coalesce(c.username, '')) LIKE ${like}`,
      `lower(coalesce(c.avito_listing_title, '')) LIKE ${like}`,
      `lower(coalesce(c.avito_listing_id, '')) LIKE ${like}`,
      `EXISTS (SELECT 1 FROM chat_messages m WHERE m.client_id = c.id AND lower(m.text) LIKE ${like})`,
    ];
    if (/^\d{3,20}$/.test(filters.q)) or.push(`coalesce(c.avito_contact_id, c.external_user_id::text) = ${add(filters.q)}`);
    const digits = filters.q.replace(/\D/g, "");
    if (digits.length >= 5) {
      const normalized = digits.length === 11 && /^[78]/.test(digits) ? digits.slice(1) : digits;
      or.push(`c.phone_digits LIKE ${add(`%${normalized}%`)}`);
      or.push(`EXISTS (SELECT 1 FROM requests r WHERE r.chat_client_id = c.id AND r.phone_digits LIKE ${add(`%${normalized}%`)})`);
    }
    parts.push(`(${or.join(" OR ")})`);
  }

  return { sql: parts.length ? `WHERE ${parts.join(" AND ")}` : "", params };
}
