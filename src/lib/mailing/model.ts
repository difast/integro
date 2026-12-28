export const mailingConsentRevision = "1.0";
export const mailingPath = "/rassylka";
export const mailingAdminPath = "/admin/rassylki";

export const mailingLimits = { subject: 140, body: 6000 } as const;

export function isMailingEmail(email: string) {
  // Адрес получателя должен быть одним почтовым ящиком без отображаемого имени и списка адресов.
  return email.length <= 120 && !email.includes("..")
    && /^[a-z0-9_!#$%&'*+\/=?^.{|}~`-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email);
}

export function mailingActionUrl(token: string, action: "confirm" | "unsubscribe") {
  return `${mailingPath}?action=${action}&token=${encodeURIComponent(token)}`;
}

export function mailingContent(subject: string, body: string) {
  if (!subject || subject.length > mailingLimits.subject || [...subject].some(char => char < " " || char.charCodeAt(0) === 127)
      || !body || body.length > mailingLimits.body) return null;
  return { subject, body };
}
