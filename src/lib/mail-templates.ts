import { company } from "@/config/company";

type RequestEmail = {
  title: string;
  fields: ReadonlyArray<readonly [label: string, value: string]>;
  description?: string;
  details: string;
  adminLink?: string | null;
};

const palette = {
  ink: "#263746",
  muted: "#5e676c",
  bronze: "#b49a72",
  bronzeSoft: "#f1ece4",
  background: "#f5f5f3",
};

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function emailLayout(title: string, body: string): string {
  return `<!doctype html>
<html lang="ru">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:0;background:${palette.background};color:${palette.ink};font-family:Arial,sans-serif">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${palette.background}">
<tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;max-width:600px;background:#fff;text-align:left">
<tr><td style="background:${palette.ink};border-bottom:3px solid ${palette.bronze};padding:20px 24px;color:#fff;font-size:21px;font-weight:bold">Интегро</td></tr>
<tr><td style="padding:24px;font-size:16px;line-height:1.5">
<h1 style="margin:0 0 18px;font-size:24px;line-height:1.25">${escapeHtml(title)}</h1>
${body}
</td></tr>
<tr><td style="padding:16px 24px;background:${palette.bronzeSoft};color:${palette.muted};font-size:13px;line-height:1.5">${escapeHtml(company.legalName)} · Автоматическое письмо</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

export function renderRequestEmail({ title, fields, description, details, adminLink }: RequestEmail) {
  const link = adminLink && /^https?:\/\//i.test(adminLink) ? adminLink : null;
  const text = [
    title, "",
    ...fields.map(([label, value]) => `${label}: ${value}`),
    ...(description ? ["", "Описание задачи:", description] : []),
    "", details,
    ...(link ? ["", `Открыть заявку в CRM: ${link}`] : []),
  ].join("\n");

  const rows = fields.map(([label, value]) => `
<tr><td style="padding:8px 12px;border-bottom:1px solid ${palette.bronzeSoft};overflow-wrap:anywhere">
<strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}
</td></tr>`).join("");
  const body = `
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${palette.background}">
${rows}
</table>
${description ? `<p style="margin:18px 0 4px"><strong>Описание задачи</strong></p>
<p style="margin:0 0 16px;overflow-wrap:anywhere">${escapeHtml(description).replaceAll(/\r\n?|\n/g, "<br>")}</p>` : ""}
<p style="margin:16px 0;color:${palette.muted};font-size:14px">${escapeHtml(details)}</p>
${link ? `<p style="margin:20px 0 0"><a href="${escapeHtml(link)}" style="display:inline-block;background:${palette.ink};color:#fff;border-radius:4px;padding:10px 16px;text-decoration:none;font-weight:bold">Открыть заявку в CRM</a></p>` : ""}`;
  return { text, html: emailLayout(title, body) };
}

export function renderAdminLoginEmail(code: string) {
  const title = "Код входа в CRM «Интегро»";
  const validity = "Код действует 10 минут. Использовать его можно один раз.";
  const note = "Если вы не запрашивали код, проигнорируйте письмо.";
  const text = [`Код входа: ${code}`, "", validity, note].join("\n");
  const body = `
<p style="margin:0 0 16px">Введите код на странице входа в CRM.</p>
<p style="margin:0 0 16px;padding:14px;background:${palette.bronzeSoft};text-align:center;font-family:Consolas,monospace;font-size:32px;font-weight:bold;letter-spacing:5px">${escapeHtml(code)}</p>
<p style="margin:0 0 8px">${validity}</p>
<p style="margin:0;color:${palette.muted};font-size:14px">${note}</p>`;
  return { subject: title, text, html: emailLayout(title, body) };
}

const mailingParagraph = (value: string) => escapeHtml(value).replaceAll(/\r\n?|\n/g, "<br>");

export function renderMailingEmail(subject: string, body: string, unsubscribeUrl: string) {
  const unsubscribe = "Отписаться от рассылки";
  return {
    subject,
    text: `${body}\n\n${company.legalName}\n${unsubscribe}: ${unsubscribeUrl}`,
    html: emailLayout(subject, `
<p style="margin:0;overflow-wrap:anywhere">${mailingParagraph(body)}</p>
<p style="margin:20px 0 0;font-size:14px"><a href="${escapeHtml(unsubscribeUrl)}" style="color:${palette.muted};text-decoration:underline">${unsubscribe}</a></p>`),
  };
}

export function renderSubscriptionEmail(confirmUrl: string) {
  const subject = "Подтвердите подписку на письма «Интегро»";
  const intro = "При отправке заявки на сайте этот адрес указали для получения информационных и рекламных писем.";
  const note = "Если вы не хотите подписываться, проигнорируйте письмо. Ссылка действует 24 часа.";
  return {
    subject,
    text: `${intro}\n\nПодтвердить подписку: ${confirmUrl}\n\n${note}`,
    html: emailLayout(subject, `
<p style="margin:0 0 16px">${intro}</p>
<p style="margin:0 0 16px"><a href="${escapeHtml(confirmUrl)}" style="display:inline-block;background:${palette.ink};color:#fff;border-radius:4px;padding:10px 16px;text-decoration:none;font-weight:bold">Подтвердить подписку</a></p>
<p style="margin:0;color:${palette.muted};font-size:14px">${note}</p>`),
  };
}
