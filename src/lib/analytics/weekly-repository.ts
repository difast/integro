import "server-only";
import { query } from "@/lib/db";
import { computeMetrics, computeTotals, emptyPlanInput } from "@/lib/sales-plan/calc";
import { getMonthlyRevenuePlan, getPlans, listDirections } from "@/lib/sales-plan/repository";
import { receiptEntries } from "@/lib/sales-plan/receipts";
import { expenseEntries } from "@/lib/sales-plan/expenses";
import { ratio } from "./filters";
import type { WeekRange, WeeklyDetail } from "./week";

const time = (column: string, cutoff = false) =>
  `${column} >= ($1::date)::timestamp AT TIME ZONE 'Europe/Moscow' AND ${column} < ($2::date + 1)::timestamp AT TIME ZONE 'Europe/Moscow'${cutoff ? ` AND ${column} < $3::timestamptz` : ""}`;
const date = (column: string) => `${column} BETWEEN $1::date AND $2::date`;
const chatKey = "coalesce('person:' || c.person_id, 'phone:' || nullif(c.phone_digits, ''), 'chat:' || c.id)";
const directKey = "coalesce('phone:' || nullif(r.phone_digits, ''), 'request:' || r.id)";
const hasContract = "(r.contract_date IS NOT NULL OR r.stage = 'won')";

const cohort = (cutoff = false) => `
  WITH events AS (
    SELECT ${chatKey} AS person, c.id, true AS chat, c.channel, c.first_seen_at AS seen,
           c.qualified_at IS NOT NULL OR coalesce(linked.qualified, false) AS qualified,
           coalesce(linked.converted, false) AS converted,
           c.status = 'open' AND c.needs_reply AS waiting,
           extract(epoch FROM answer.sent - incoming.first_in) AS seconds,
           coalesce(nullif(trim(concat_ws(' ', c.first_name, c.last_name)), ''), 'Диалог') AS title
      FROM chat_clients c
      LEFT JOIN LATERAL (
        SELECT bool_or(r.service <> '' OR r.stage IN ('negotiation', 'priced', 'won') OR r.contract_date IS NOT NULL) AS qualified,
               bool_or(${hasContract}) AS converted
          FROM requests r WHERE r.chat_client_id = c.id
      ) linked ON true
      LEFT JOIN LATERAL (
        SELECT min(m.created_at) AS first_in FROM chat_messages m
          WHERE m.client_id = c.id AND m.direction = 'in' AND m.author = 'client'
      ) incoming ON true
      LEFT JOIN LATERAL (
        SELECT min(coalesce(m.sent_at, m.created_at)) AS sent FROM chat_messages m
          WHERE m.client_id = c.id AND m.direction = 'out' AND m.author = 'operator' AND m.status = 'sent'
            ${cutoff ? "AND coalesce(m.sent_at, m.created_at) < $3::timestamptz" : ""}
            AND coalesce(m.sent_at, m.created_at) >= incoming.first_in
      ) answer ON true
      WHERE ${time("c.first_seen_at", cutoff)}
    UNION ALL
    SELECT ${directKey}, r.id, false, r.channel, r.created_at,
           r.service <> '' OR r.stage IN ('negotiation', 'priced', 'won') OR r.contract_date IS NOT NULL,
           ${hasContract}, false, NULL::numeric, r.name
      FROM requests r WHERE r.chat_client_id IS NULL AND ${time("r.created_at", cutoff)}
  ), people AS (
    SELECT DISTINCT ON (person) person, channel,
           bool_or(qualified) OVER (PARTITION BY person) AS qualified,
           bool_or(converted) OVER (PARTITION BY person) AS converted
      FROM events ORDER BY person, seen, id
  )
`;

type CurrencyRow = { currency: string; count: number; amount: number };
const currencyRows = (rows: { currency: string; count: string; amount: string }[]): CurrencyRow[] =>
  rows.map((row) => ({ currency: row.currency, count: Number(row.count), amount: Number(row.amount) }));

export async function weeklyReport(range: WeekRange, cutoff?: Date) {
  const params = [range.from, range.to];
  const timed = cutoff ? [...params, cutoff] : params;
  const [channels, response, contracts, payments, expenses, loss, services] = await Promise.all([
    query<{ channel: string; total: number; qualified: number; converted: number }>(
      `${cohort(Boolean(cutoff))}
       SELECT channel, count(*)::int AS total, count(*) FILTER (WHERE qualified)::int AS qualified,
              count(*) FILTER (WHERE qualified AND converted)::int AS converted
         FROM people GROUP BY channel ORDER BY total DESC, channel`, timed),
    query<{ median: number | null; waiting: number }>(
      `${cohort(Boolean(cutoff))}
       SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY seconds) AS median,
              count(*) FILTER (WHERE waiting)::int AS waiting FROM events WHERE chat`, timed),
    query<{ currency: string; count: string; amount: string }>(
      `SELECT r.currency, count(*) AS count, coalesce(sum(r.deal_amount), 0) AS amount
         FROM requests r WHERE ${date("r.contract_date")} GROUP BY r.currency ORDER BY r.currency`, params),
    query<{ currency: string; count: string; amount: string }>(
      `SELECT currency, count(DISTINCT request_id) AS count, coalesce(sum(amount), 0) AS amount
         FROM ${receiptEntries} WHERE ${date("paid_on")} GROUP BY currency ORDER BY currency`, params),
    query<{ amount: string }>(`SELECT coalesce(sum(amount), 0) AS amount FROM ${expenseEntries} WHERE ${date("paid_on")}`, params),
    query<{ label: string; count: number }>(
      `SELECT coalesce(lr.title, 'Причина не указана') AS label, count(*)::int AS count
         FROM requests r LEFT JOIN loss_reasons lr ON lr.id = r.loss_reason_id
        WHERE ${time("r.created_at", Boolean(cutoff))} AND r.stage = 'lost' GROUP BY 1 ORDER BY 2 DESC, 1`, timed),
    query<{ label: string; count: number }>(
      `SELECT coalesce(nullif(service_title, ''), 'Услуга не указана') AS label, count(*)::int AS count
         FROM requests r WHERE ${time("r.created_at", Boolean(cutoff))} GROUP BY 1 ORDER BY 2 DESC, 1`, timed),
  ]);
  const sum = (key: "total" | "qualified" | "converted") => channels.reduce((total, row) => total + row[key], 0);
  const qualified = sum("qualified");
  const cash = currencyRows(payments);
  const contract = currencyRows(contracts);
  return {
    contacts: sum("total"), qualified, conversion: ratio(sum("converted"), qualified),
    median: response[0]?.median ?? null, waiting: response[0]?.waiting ?? 0,
    contracts: contract, contractCount: contract.reduce((count, row) => count + row.count, 0),
    payments: cash, revenue: cash.find((row) => row.currency === "RUB")?.amount ?? 0,
    expenses: Number(expenses[0]?.amount ?? 0), channels, loss, services,
  };
}

export async function weeklyPlan(to: string) {
  const period = to.slice(0, 7);
  const [plans, directions, payments, monthlyPlan] = await Promise.all([
    getPlans(period), listDirections(),
    query<{ amount: string }>(
      `SELECT coalesce(sum(receipts.amount), 0) AS amount
         FROM ${receiptEntries} JOIN requests r ON r.id = receipts.request_id
        WHERE ${date("receipts.paid_on")} AND receipts.currency = 'RUB' AND r.direction_id IS NOT NULL`,
      [`${period}-01`, to],
    ),
    getMonthlyRevenuePlan(period),
  ]);
  const plan = monthlyPlan?.amount ?? computeTotals(directions.map(({ id }) => computeMetrics(plans[id]?.input ?? emptyPlanInput(), null))).revenue.plan;
  return { period, plan, progress: plan === null ? null : ratio(Number(payments[0]?.amount ?? 0), plan).value };
}

export const WEEKLY_PAGE_SIZE = 20;

export async function weeklyRows(range: WeekRange, detail: WeeklyDetail, offset: number) {
  const eventsWhere = {
    contacts: "true",
    qualified: "p.qualified",
    reply: "e.chat AND (e.waiting OR e.seconds IS NOT NULL)",
    conversion: "p.qualified",
  };
  const eventSql = `${cohort()}
    SELECT e.id::text AS id, e.title, e.channel, e.chat,
           to_char(e.seen AT TIME ZONE 'Europe/Moscow', 'DD.MM.YYYY') AS day,
           CASE WHEN e.chat AND e.waiting THEN 'Ждёт ответа' END AS note,
           p.converted, e.seconds, null::text AS currency, null::numeric AS amount
      FROM events e JOIN people p USING (person)
     WHERE ${detail in eventsWhere ? eventsWhere[detail as keyof typeof eventsWhere] : "false"}
     ORDER BY e.seen DESC, e.id`;
  const contractSql = `SELECT r.id::text, r.name AS title, r.channel, false AS chat,
      to_char(r.contract_date, 'DD.MM.YYYY') AS day, null::text AS note, null::boolean AS converted,
      null::numeric AS seconds, r.currency, r.deal_amount AS amount
    FROM requests r WHERE ${date("r.contract_date")}
    ORDER BY r.contract_date DESC, r.id`;
  const paymentSql = `SELECT r.id::text, r.name AS title, r.channel, false AS chat,
      to_char(receipts.paid_on, 'DD.MM.YYYY') AS day, null::text AS note, null::boolean AS converted,
      null::numeric AS seconds, receipts.currency, sum(receipts.amount) AS amount
    FROM ${receiptEntries} JOIN requests r ON r.id = receipts.request_id
    WHERE ${date("receipts.paid_on")}
    GROUP BY r.id, receipts.paid_on, receipts.currency
    ORDER BY receipts.paid_on DESC, r.id, receipts.currency`;
  const expenseSql = `SELECT CASE WHEN campaign_id IS NULL THEN id::text ELSE 'marketing:' || id::text END AS id,
          title, null::text AS channel, false AS chat, to_char(paid_on, 'DD.MM.YYYY') AS day,
          CASE WHEN campaign_id IS NOT NULL THEN 'Маркетинг' END AS note,
          null::boolean AS converted, null::numeric AS seconds, 'RUB' AS currency, amount
      FROM ${expenseEntries} WHERE ${date("paid_on")} ORDER BY paid_on DESC, entries.id, campaign_id NULLS FIRST`;
  return query<{ id: string; title: string; channel: string | null; chat: boolean; day: string; note: string | null; converted: boolean | null; seconds: string | null; currency: string | null; amount: string | null }>(
    `${detail === "expenses" ? expenseSql : detail === "contracts" ? contractSql : detail === "payments" ? paymentSql : eventSql} LIMIT $3 OFFSET $4`,
    [range.from, range.to, WEEKLY_PAGE_SIZE + 1, offset],
  );
}
