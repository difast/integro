export const reviewLabels = {
  fast_fill: "Форма заполнена менее чем за 20 секунд",
  contact_only: "В описании только контактные данные",
  repeat_phone: "Заявка с этим телефоном уже была за последние сутки",
  repeat_email: "Заявка с этой почтой уже была за последние сутки",
} as const;

export type ReviewReason = keyof typeof reviewLabels;

export function hasContactOnlyDescription(value: string): boolean {
  const text = value.trim();
  if (!text) return false;
  // Проверяем содержимое, а не имя, домен почты, префикс телефона или скорость заполнения.
  const remaining = text
    .replace(/[^\s,;<>]+@[^\s,;<>]+\.[^\s,;<>]+/gu, "")
    .replace(/\+?[\d().\s-]{10,}/g, (part) => {
      const digits = part.replace(/\D/g, "").length;
      return digits >= 10 && digits <= 15 ? "" : part;
    })
    .replace(/(?<!\p{L})(?:телефон|тел|почта|email|e-mail)(?!\p{L})/giu, "");
  return remaining !== text && !/[\p{L}\p{N}]/u.test(remaining);
}
