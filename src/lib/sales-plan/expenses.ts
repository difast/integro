import { query } from "@/lib/db";
import { periodToDate } from "./period";

export type Expense = {
  id: string;
  date: string;
  title: string;
  amount: string;
  version: number;
};

export const EXPENSES_PER_PAGE = 4;

export async function getExpenseMonths(first: string, last: string) {
  const rows = await query<{ period: string; total: string; count: number }>(
    `SELECT to_char(paid_on, 'YYYY-MM') AS period, sum(amount)::text AS total, count(*)::int AS count
       FROM finance_expenses WHERE paid_on >= $1::date AND paid_on < ($2::date + interval '1 month')
       GROUP BY 1`,
    [periodToDate(first), periodToDate(last)],
  );
  return Object.fromEntries(rows.map(({ period, total, count }) => [period, { total: Number(total), count }]));
}

export async function listExpenses(period: string, page: number): Promise<Expense[]> {
  return query<Expense>(
    `SELECT id, to_char(paid_on, 'YYYY-MM-DD') AS date, title, amount::text, version
       FROM finance_expenses WHERE paid_on >= $1::date AND paid_on < ($1::date + interval '1 month')
       ORDER BY paid_on DESC, id DESC LIMIT $2 OFFSET $3`,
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
