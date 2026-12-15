import { periodLabel } from "@/lib/sales-plan/period";

export const taxPath = "/admin/nalogi";
export const taxStatuses = {
  review: "Требует проверки",
  expected: "Ожидается",
  overdue: "Просрочено",
  paid: "Оплачено",
  filed: "Сдано",
  excluded: "Не применимо",
} as const;
export type TaxStatus = keyof typeof taxStatuses;
export type TaxKind = "payment" | "report" | "notice";
export const kinds = { payment: "Платёж", report: "Отчёт", notice: "Уведомление" } as const;
export const documentKinds = { report: "Отчётность", receipt: "Квитанция", order: "Платёжное поручение" } as const;
export type TaxDocumentKind = keyof typeof documentKinds;
export type TaxPaymentMonth = { period: string; taxes: number | null; insurance: number | null; other: number | null };

export function taxPaymentTotal({ taxes, insurance, other }: TaxPaymentMonth): number | null {
  const values = [taxes, insurance, other].filter(value => value !== null);
  return values.length ? values.reduce((sum, value) => sum + Math.round(value * 100), 0) / 100 : null;
}

const titles: Record<string, string> = {
  efs1_service: "ЕФС-1 · страховой стаж", ndfl_notice: "Уведомление по НДФЛ", ndfl_payment: "Уплата НДФЛ",
  injury_payment: "Взносы на травматизм", "6ndfl_annual": "Годовой 6-НДФЛ", insurance_notice: "Уведомление по страховым взносам",
  personal_data: "Персонифицированные сведения", insurance_payment: "Страховые взносы",
  usn_return: "Декларация по УСН", usn_annual_payment: "Годовой платёж по УСН", financial_statements: "Бухгалтерская отчётность",
  "6ndfl": "Расчёт 6-НДФЛ", efs1_section2: "ЕФС-1 · взносы на травматизм", rsv: "Расчёт по страховым взносам",
  usn_notice: "Уведомление по авансу УСН", vat_return: "Декларация по НДС", usn_payment: "Аванс по УСН",
  vat_payment_1: "НДС · первый платёж", vat_payment_2: "НДС · второй платёж", vat_payment_3: "НДС · третий платёж",
  efs1_hire: "ЕФС-1 · приём на работу", sfr_sout_transition: "Сведения о СОУТ и медосмотрах",
};
export const conditions: Record<string, string> = {
  special_service_periods: "Есть периоды стажа, подлежащие отражению",
  ndfl_withheld_positive: "За соответствующий период удержан НДФЛ",
  injury_amount_positive: "Взносы начислены по тарифу компании",
  tax_agent_reporting_required: "Компания является налоговым агентом за период",
  director_or_other_insured_persons: "Есть директор или другие застрахованные лица",
  always: "Подтвердить режим компании и обязанность за период",
  usn_due_positive: "По расчёту УСН есть сумма к уплате",
  insured_employer: "Компания сдаёт отчёт за период как страхователь",
  efs1_section2_replaced: "Квартальный раздел 2 ЕФС-1 по травматизму за периоды с 2027 года заменён отчётностью в ФНС",
  sout_transition: "Компания представляет переходные сведения о СОУТ и медосмотрах по состоянию на 1 января 2027 года",
  vat_reporting_required: "Проверить обязанность подать декларацию. Для освобождения на УСН сверить доходы и предел 20 млн ₽ по ст. 145 НК РФ, отдельно проверить агентские и импортные операции",
  vat_payment_required: "По декларации есть НДС к уплате. Подтвердить, что к платежу применяется уплата равными долями",
  hire_order_2026_08_12: "Подтвердить дату приказа о приёме и дату отправки сведений",
  manual: "Подтвердить основание, применимость и сроки по данным компании",
};

export function taxTitle(event: { code: string; title: string | null }) {
  return event.title ?? titles[event.code] ?? "Налоговое обязательство";
}

export const dateLabel = (date: string) => date.split("-").reverse().join(".");
const inflectedMonth = new Intl.DateTimeFormat("ru-RU", { month: "long", day: "numeric", timeZone: "UTC" });
const romanQuarters = ["I", "II", "III", "IV"];

export function taxPeriodLabel(period: string): string {
  if (/^20\d{2}$/.test(period)) return `${period} год`;
  if (/^20\d{2}-Q[1-4]$/.test(period)) return `${romanQuarters[Number(period.at(-1)) - 1]} квартал ${period.slice(0, 4)}`;
  if (/^20\d{2}-(0[1-9]|1[0-2])$/.test(period)) return periodLabel(period);
  if (isTaxDate(period)) return dateLabel(period);
  const range = /^(20\d{2})-(0[1-9]|1[0-2])-(01_22|23_end)$/.exec(period);
  if (!range) return "Период требует уточнения";
  const year = Number(range[1]);
  const month = Number(range[2]);
  const firstPeriod = range[3] === "01_22";
  const end = firstPeriod ? 22 : new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${firstPeriod ? 1 : 23}–${inflectedMonth.format(new Date(Date.UTC(year, month - 1, end)))} ${year}`;
}

export const taxDate = (now = new Date()) => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit",
}).format(now);

export function isTaxDate(value: string): boolean {
  return /^20\d{2}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

export function taxStatus(event: {
  applicability: string; execution: string; deadline_source: string | null;
  due: string; checked_on: string | null;
}, today: string): TaxStatus {
  if (event.applicability === "excluded") return "excluded";
  if (event.applicability !== "applies") return "review";
  if (event.execution === "paid" || event.execution === "filed") return event.execution;
  if (!event.deadline_source || event.execution !== "open") return "review";
  if (event.due >= today) return "expected";
  return event.checked_on && event.checked_on > event.due ? "overdue" : "review";
}

export const rubles = (amount: number | null) => amount === null ? "Неизвестно" : new Intl.NumberFormat("ru-RU", {
  style: "currency", currency: "RUB", maximumFractionDigits: 2,
}).format(amount);
