import { parseDate } from "@/lib/requests/parse";

const minute = 60_000;
const day = 24 * 60 * minute;
const offset = 3 * 60 * minute;
const clock = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
const validTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export type SalesCalendar = {
  enabledAt: string; days: number[]; open: string; close: string; closed: string[];
  phone: number; site: number; messages: number; standardQuote: number;
  complexQuoteDays: number; handoff: number; followDays: number[]; maturityDays: number | null;
};

export function parseCalendar(data: FormData): Omit<SalesCalendar, "enabledAt"> | null {
  const open = String(data.get("open") ?? "");
  const close = String(data.get("close") ?? "");
  const days = [...new Set(data.getAll("days").map(Number))].sort();
  const closed = [...new Set(String(data.get("closed") ?? "").split(/[\s,;]+/).filter(Boolean))];
  const number = (key: string) => /^\d+$/.test(String(data.get(key) ?? "")) ? Number(data.get(key)) : NaN;
  const values = {
    phone: number("phone"), site: number("site"), messages: number("messages"), standardQuote: number("standardQuote"),
    complexQuoteDays: number("complexQuoteDays"), handoff: number("handoff"),
  };
  const maturityDays = data.get("maturityDays") ? number("maturityDays") : null;
  const followDays = String(data.get("followDays") ?? "").split(/[ ,]+/).filter(Boolean).map(Number);
  if (!validTime.test(open) || !validTime.test(close) || open >= close || !days.length ||
      days.some(n => !Number.isInteger(n) || n < 0 || n > 6) || closed.length > 100 ||
      closed.some(d => parseDate(d) !== d) ||
      Object.values(values).some(n => !Number.isSafeInteger(n) || n < 1 || n > 1440) ||
      values.complexQuoteDays > 30 || (maturityDays !== null && (!Number.isInteger(maturityDays) || maturityDays < 1 || maturityDays > 365)) || followDays.length > 6 ||
      followDays.some((n, i) => !Number.isInteger(n) || n < 1 || n > 90 || (i > 0 && n <= followDays[i - 1]!))) return null;
  return { open, close, days, closed, ...values, maturityDays, followDays };
}

function startOfDay(time: number) { return Math.floor((time + offset) / day) * day - offset; }

function isWorkday(start: number, calendar: SalesCalendar) {
  const date = new Date(start + offset);
  return calendar.days.includes(date.getUTCDay()) && !calendar.closed.includes(date.toISOString().slice(0, 10));
}

export function addWorkMinutes(at: Date, amount: number, calendar: SalesCalendar): Date {
  let remaining = amount * minute;
  const from = at.getTime();
  for (let start = startOfDay(from); ; start += day) {
    if (!isWorkday(start, calendar)) continue;
    const open = Math.max(from, start + clock(calendar.open) * minute);
    const available = start + clock(calendar.close) * minute - open;
    if (available <= 0) continue;
    if (remaining <= available) return new Date(open + remaining);
    remaining -= available;
  }
}

export function workdayDeadline(at: Date, count: number, calendar: SalesCalendar, end = false): Date {
  for (let start = startOfDay(at.getTime()) + day; ; start += day) {
    if (isWorkday(start, calendar) && --count === 0) return new Date(start + clock(end ? calendar.close : calendar.open) * minute);
  }
}

export function calendarFollowup(at: Date, count: number, calendar: SalesCalendar): Date {
  return addWorkMinutes(new Date(startOfDay(at.getTime()) + count * day), 0, calendar);
}

export function localTime(date: Date | null): string {
  return date ? new Date(date.getTime() + offset).toISOString().slice(0, 16) : "";
}

export function readLocalTime(value: FormDataEntryValue | null): Date | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d\d:\d\d$/.test(value)) return null;
  const date = new Date(value + ":00+03:00");
  return Number.isFinite(date.getTime()) && localTime(date) === value ? date : null;
}
