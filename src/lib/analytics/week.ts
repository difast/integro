import { parseDate } from "@/lib/requests/parse";
import { moscowToday } from "./filters";

export type WeekRange = { from: string; to: string };

function move(day: string, delta: number) {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

function monday(day: string) {
  const weekday = new Date(day + "T00:00:00Z").getUTCDay();
  return move(day, -((weekday + 6) % 7));
}

export function analyticsWeek(raw: unknown, now = new Date()) {
  const today = moscowToday(now);
  const current = monday(today);
  const parsed = typeof raw === "string" ? parseDate(raw) : null;
  const from = parsed && parsed !== "bad" && parsed <= today ? monday(parsed) : current;
  const sunday = move(from, 6);
  const to = sunday > today ? today : sunday;
  return {
    range: { from, to },
    previous: { from: move(from, -7), to: move(to, -7) },
    sunday,
    current,
    next: from < current ? move(from, 7) : null,
    today,
  };
}

export const weeklyDetails = {
  contacts: "Новые обращения",
  qualified: "Целевые обращения",
  reply: "Ответы сотрудников",
  contracts: "Договоры",
  conversion: "Конверсия в договор",
  payments: "Поступления",
  expenses: "Расходы и маржа",
};
export type WeeklyDetail = keyof typeof weeklyDetails;

export function isWeeklyDetail(value: unknown): value is WeeklyDetail {
  return typeof value === "string" && Object.hasOwn(weeklyDetails, value);
}

/** Последняя наступившая рассылка по московскому календарю. */
export function dueWeeklyDigest(now: Date) {
  let from = monday(moscowToday(now));
  let to = move(from, 6);
  let cutoff = new Date(to + "T20:00:00+03:00");
  if (now < cutoff) {
    from = move(from, -7);
    to = move(to, -7);
    cutoff = new Date(to + "T20:00:00+03:00");
  }
  return { range: { from, to }, previous: { from: move(from, -7), to: move(to, -7) }, cutoff };
}
