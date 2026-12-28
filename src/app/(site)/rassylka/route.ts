import { confirmMailingSubscription, unsubscribeMailing } from "@/lib/mailing/repository";
import { isUuid } from "@/lib/requests/repository";

const headers = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};

function screen(title: string, text: string, form = "", status = 200) {
  return new Response(`<!doctype html><html lang="ru"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} — Интегро</title></head>
  <body style="margin:0;background:#e8edf1;color:#263746;font:16px/1.5 Arial,sans-serif;padding:24px">
  <main style="max-width:520px;margin:8vh auto;background:white;border-top:4px solid #b49a72;padding:24px">
  <p style="font-weight:700">Интегро</p><h1>${title}</h1><p>${text}</p>${form}
  <p><a style="color:#263746" href="/">На главную</a></p></main></body></html>`, { headers, status });
}

function invalid() {
  return screen("Ссылка недействительна", "Проверьте, что открыли полную ссылку из письма.", "", 400);
}

export function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const token = params.get("token");
  const action = params.get("action");
  if (!isUuid(token) || (action !== "confirm" && action !== "unsubscribe")) return invalid();
  const confirm = action === "confirm";
  const title = confirm ? "Подтвердить подписку" : "Отписаться от рассылки";
  return screen(title, confirm
    ? "Подтвердите, что хотите получать информационные и рекламные письма «Интегро»."
    : "Подтвердите отказ от информационных и рекламных писем «Интегро».",
  `<form method="post" action="/rassylka"><input type="hidden" name="action" value="${action}">
    <input type="hidden" name="token" value="${token}">
    <button style="border:0;background:#263746;color:white;padding:12px 16px;border-radius:4px;font:inherit;cursor:pointer">${title}</button></form>`);
}

export async function POST(request: Request) {
  const data = await request.formData().catch(() => null);
  const action = data?.get("action");
  const token = data?.get("token");
  if (!isUuid(token) || (action !== "confirm" && action !== "unsubscribe")) return invalid();
  try {
    if (action === "unsubscribe") {
      if (!await unsubscribeMailing(token)) return invalid();
      return screen("Вы отписались", "Мы прекратили отправку рассылки на этот адрес.");
    }
    if (await confirmMailingSubscription(token)) return screen("Подписка подтверждена", "Теперь вы можете получать письма «Интегро».");
    return screen("Подписка не подтверждена", "Ссылка уже использована или истёк срок её действия.", "", 400);
  } catch {
    return screen("Сервис временно недоступен", "Попробуйте ещё раз немного позже.", "", 503);
  }
}
