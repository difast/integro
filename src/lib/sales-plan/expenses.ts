import { query } from "@/lib/db";
import { periodToDate, shiftPeriod } from "./period";

export type Expense = {
  id: string;
  date: string;
  title: string;
  amount: string;
  version: number;
};

type ExpenseEntry = Expense & { campaignId: string | null };

// Обе части журнала учитываются по дате оплаты. Рекламные платежи остаются в ad_expenses.
export const expenseEntries = `(
  SELECT id, paid_on, title, amount, version, NULL::uuid AS campaign_id
    FROM finance_expenses
  UNION ALL
  SELECT e.id, e.paid_on, l.title, e.amount, e.revision, e.campaign_id
    FROM ad_expenses e
    JOIN ad_campaigns c ON c.id = e.campaign_id
    JOIN marketing_links l ON l.id = c.link_id
) AS entries`;

export const EXPENSES_PER_PAGE = 4;

export async function getExpenseMonths(first: string, last: string) {
  const rows = await expenseMonthsBetween(periodToDate(first), periodToDate(shiftPeriod(last, 1)));
  return Object.fromEntries(rows.map(({ period, ...totals }) => [period, totals]));
}

export async function expenseMonthsBetween(from: string, before: string) {
  const rows = await query<{ period: string; total: string; marketing: string; count: number }>(
    `SELECT to_char(paid_on, 'YYYY-MM') AS period, sum(amount) AS total,
            coalesce(sum(amount) FILTER (WHERE campaign_id IS NOT NULL), 0) AS marketing, count(*)::int AS count
       FROM ${expenseEntries} WHERE paid_on >= $1::date AND paid_on < $2::date
       GROUP BY 1 ORDER BY 1 DESC`,
    [from, before],
  );
  return rows.map(({ period, total, marketing, count }) => ({ period, total: Number(total), marketing: Number(marketing), count }));
}

export async function listExpenses(period: string, page: number): Promise<ExpenseEntry[]> {
  return query<ExpenseEntry>(
    `SELECT id, to_char(paid_on, 'YYYY-MM-DD') AS date, title, amount::text, version, campaign_id AS "campaignId"
       FROM ${expenseEntries} WHERE paid_on >= $1::date AND paid_on < ($1::date + interval '1 month')
       ORDER BY paid_on DESC, id DESC, campaign_id NULLS FIRST LIMIT $2 OFFSET $3`,
    [periodToDate(period), EXPENSES_PER_PAGE, (page - 1) * EXPENSES_PER_PAGE],
  );
}

export async function saveExpense(expense: Expense): Promise<boolean> {
  const { id, date, title, amount, version } = expense;
  if (version === 0) {
    const [row] = await query<{ id: string }>(
      `INSERT INTO finance_expenses (id, paid_on, title, amount) VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO NOTHING RETURNING id`,
      [id, date, title, amount],
    );
    if (row) return true;
    // A retry after a lost response should succeed only if the original entry still matches.
    const [existing] = await query<{ id: string }>(
      `SELECT id FROM finance_expenses WHERE id = $1 AND paid_on = $2 AND title = $3 AND amount = $4 AND version = 1`,
      [id, date, title, amount],
    );
    return Boolean(existing);
  }

  const [row] = await query<{ id: string }>(
    `UPDATE finance_expenses SET paid_on = $2, title = $3, amount = $4, version = version + 1
       WHERE id = $1 AND version = $5 RETURNING id`,
    [id, date, title, amount, version],
  );
  return Boolean(row);
}

export async function deleteExpense(id: string, version: number): Promise<boolean> {
  const [row] = await query<{ id: string }>("DELETE FROM finance_expenses WHERE id = $1 AND version = $2 RETURNING id", [id, version]);
  return Boolean(row);
}
