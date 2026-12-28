export const adPlatforms = {
  avito: "Авито Услуги",
  yandex_business: "Яндекс Бизнес",
  yandex_direct: "Яндекс Директ",
  social_post: "Рекламный пост",
} as const;
export const adStatuses = { planned: "Запланирована", active: "Идёт", paused: "На паузе", completed: "Завершена" } as const;
export const contactTypes = { call: "Звонок", message: "Сообщение", other: "Другой контакт" } as const;

export const adExpenseKinds = {
  avito_subscription: "Месячная подписка",
  avito_listing: "Плата за объявления",
  other: "Без категории",
} as const;

export type AdExpenseKind = keyof typeof adExpenseKinds;
export type AdPlatform = keyof typeof adPlatforms;
export type AdStatus = keyof typeof adStatuses;
export type ContactType = keyof typeof contactTypes;
export type Campaign = {
  id: string; link_id: number; title: string; slug: string; utm_source: string; utm_medium: string; utm_campaign: string;
  target_path: string; platform: AdPlatform; status: AdStatus; service: string; starts_on: string; ends_on: string | null;
  placement: string; publication_url: string | null; published_on: string | null; revision: number;
};
export type CampaignInput = Pick<Campaign, "title" | "platform" | "status" | "service" | "starts_on" | "ends_on" | "placement" | "publication_url" | "published_on">;
export type AdExpense = { id: string; campaign_id: string; paid_on: string; month: string; amount: string; description: string; kind: AdExpenseKind; revision: number };
export type CampaignMetrics = { plan: number | null; spend: number | null; cash: number | null; leads: number; won: number; revenue: number };

export const adToday = (now = new Date()) => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit",
}).format(now);

export function adMoney(amount: number | null): string {
  return amount === null ? "—" : new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 2 }).format(amount);
}
