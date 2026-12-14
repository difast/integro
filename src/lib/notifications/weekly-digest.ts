import "server-only";
import { formatDuration, formatMoney, formatPercent } from "@/lib/analytics/filters";
import { dueWeeklyDigest } from "@/lib/analytics/week";
import { weeklyPlan, weeklyReport } from "@/lib/analytics/weekly-repository";
import { query, withTransaction } from "@/lib/db";
import { channelLabel, isRequestChannel } from "@/lib/requests/funnel";
import { formatRub } from "@/lib/sales-plan/calc";
import { margin } from "@/lib/sales-plan/finance";
import { absoluteUrl } from "@/lib/site";

type Report = Awaited<ReturnType<typeof weeklyReport>>;
type Plan = Awaited<ReturnType<typeof weeklyPlan>>;

const rub = (amount: number) => formatRub(amount, true);
const pct = (value: number | null) => value === null ? "—" : `${value.toLocaleString("ru-RU", { maximumFractionDigits: 1 })} %`;
const currencies = (rows: Report["payments"]) =>
  rows.length ? rows.map(({ currency, amount, count }) => `${formatMoney(amount, currency)} (${count})`).join(" · ") : "—";
const dateLabel = (date: string) => date.split("-").reverse().join(".");

function reportLines(current: Report, previous: Report, plan: Plan, previousPlan: Plan) {
  const net = margin(current.revenue, current.expenses);
  const priorNet = margin(previous.revenue, previous.expenses);
  const compare = (label: string, value: string | number, prior: string | number) => `${label}: ${value} · ранее ${prior}`;
  const progress = (item: Plan) => `${pct(item.progress === null ? null : item.progress * 100)} из ${formatRub(item.plan, true)}`;
  const groups = [
    { heading: "Новые обращения по каналам", rows: current.channels.map(({ channel, total }) => ({
      label: isRequestChannel(channel) ? channelLabel(channel) : channel,
      count: total,
    })) },
    { heading: "Услуги в заявках", rows: current.services },
    { heading: "Причины отказов", rows: current.loss },
  ];
  return [
    compare("Новые обращения", current.contacts, previous.contacts),
    compare("Целевые обращения", current.qualified, previous.qualified),
    compare("Медиана первого ответа сотрудника", formatDuration(current.median), formatDuration(previous.median)),
    compare("Ждут ответа", current.waiting, previous.waiting),
    compare("Заключено договоров", current.contractCount, previous.contractCount),
    compare("Суммы договоров по валютам", currencies(current.contracts), currencies(previous.contracts)),
    compare("Конверсия в договор", `${formatPercent(current.conversion)} (${current.conversion.numerator} из ${current.conversion.denominator})`,
      `${formatPercent(previous.conversion)} (${previous.conversion.numerator} из ${previous.conversion.denominator})`),
    compare("Поступления в рублях", rub(current.revenue), rub(previous.revenue)),
    compare("Поступления по валютам", currencies(current.payments), currencies(previous.payments)),
    compare("Выполнение плана месяца", progress(plan), progress(previousPlan)),
    compare("Расходы", rub(current.expenses), rub(previous.expenses)),
    compare("Маржа", `${formatRub(net.amount, true)} (${pct(net.percent)})`, `${formatRub(priorNet.amount, true)} (${pct(priorNet.percent)})`),
    ...groups.flatMap(({ heading, rows }) => ["", heading, ...(rows.length ? rows.map(({ label, count }) => `${label} — ${count}`) : ["Нет записей"])]),
  ];
}

function splitDigest(heading: string, lines: string[], link: string | null) {
  // На каждой части оставляем запас под заголовок и номер. Оба бота принимают до 4000 символов.
  const chunks: string[] = [];
  let chunk = "";
  for (const line of lines.flatMap((line) => line.length > 3500 ? line.match(/[\s\S]{1,3500}/g) ?? [] : [line])) {
    if (chunk.length + line.length + 1 > 3600) {
      chunks.push(chunk);
      chunk = "";
    }
    chunk += (chunk ? "\n" : "") + line;
  }
  chunks.push(chunk);
  return chunks.map((body, index) =>
    [heading + (chunks.length > 1 ? ` · ${index + 1}/${chunks.length}` : ""), body, index === 0 ? link : null].filter(Boolean).join("\n\n"),
  );
}

export async function enqueueWeeklyDigest(now = new Date()): Promise<number> {
  const { range, previous, cutoff } = dueWeeklyDigest(now);
  const key = `weekly:${range.from}:`;
  await query(
    `INSERT INTO app_settings (key, value)
     SELECT 'weekly_digest_start', to_jsonb($1::timestamptz)
     WHERE NOT EXISTS (SELECT 1 FROM app_settings WHERE key = 'weekly_digest_start')
     ON CONFLICT (key) DO NOTHING`,
    [now],
  );
  const [ready] = await query<{ ready: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM app_settings
        WHERE key = 'weekly_digest_start' AND (value #>> '{}')::timestamptz <= $1
     ) AND EXISTS (
       SELECT 1 FROM notification_recipients WHERE account = 'primary' AND active AND created_at <= $1
     ) AND NOT EXISTS (SELECT 1 FROM notifications WHERE dedupe_key = $2) AS ready`,
    [cutoff, key + "1"],
  );
  if (!ready?.ready) return 0;
  const previousCutoff = new Date(cutoff.getTime() - 7 * 86400_000);
  const [current, prior, plan, earlierPlan] = await Promise.all([
    weeklyReport(range, cutoff), weeklyReport(previous, previousCutoff), weeklyPlan(range.to), weeklyPlan(previous.to),
  ]);
  const title = `Итоги недели ${dateLabel(range.from)}–${dateLabel(range.to)}`;
  const link = `/admin/analitika?week=${range.from}`;
  const parts = splitDigest(
    title,
    [`Понедельник — воскресенье, срез на 20:00 МСК. Сравнение с ${dateLabel(previous.from)}–${dateLabel(previous.to)}.`, "", ...reportLines(current, prior, plan, earlierPlan)],
    absoluteUrl(link),
  );
  return withTransaction(async (db) => {
    for (const [index, body] of parts.entries()) {
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO notifications (type, channel, title, body, link, dedupe_key, external_body)
         VALUES ('weekly_report', 'system', $1, $2, $3, $4, $5) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`,
        [title, parts.length === 1 ? "Показатели недели доступны в аналитике." : `Показатели недели · часть ${index + 1} из ${parts.length}.`, link, key + (index + 1), body],
      );
      if (!rows[0]) {
        if (index === 0) return 0;
        throw new Error("Часть еженедельной сводки уже существует.");
      }
      await db.query(
        `INSERT INTO notification_deliveries (notification_id, transport, target_id)
         SELECT $1, transport, id FROM notification_recipients
          WHERE account = 'primary' AND active AND created_at <= $2 ON CONFLICT DO NOTHING`,
        [rows[0].id, cutoff],
      );
    }
    return parts.length;
  });
}
