"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { deleteExpenseAction, saveExpenseAction } from "@/app/admin/plan-prodazh/expense-actions";
import { formatRub } from "@/lib/sales-plan/calc";
import type { Expense } from "@/lib/sales-plan/expenses";
import { financeUrl } from "@/lib/sales-plan/finance";
import { shiftPeriod } from "@/lib/sales-plan/period";

const primary = "inline-flex min-h-9 items-center gap-1.5 rounded-[var(--radius-control)] bg-dark px-3 text-sm font-medium text-white hover:bg-dark-800 disabled:opacity-50";
const secondary = "inline-flex min-h-9 items-center rounded-[var(--radius-control)] border border-line-strong bg-white px-2.5 text-sm text-ink hover:border-dark disabled:opacity-50";
const field = "mt-1 block min-h-10 w-full min-w-0 rounded-[var(--radius-control)] border border-line-strong bg-white px-2.5 text-sm text-ink";

export function ExpenseLedger({ period, today, expenses, total, marketing, count, page, pages }: {
  period: string;
  today: string;
  expenses: (Expense & { campaignId: string | null })[];
  total: number;
  marketing: number;
  count: number;
  page: number;
  pages: number;
}) {
  const [form, setForm] = useState<Expense | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const monthStart = `${period}-01`;
  const monthEnd = new Date(Date.parse(`${shiftPeriod(period, 1)}-01T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

  useEffect(() => {
    if (!form) return;
    const preventLeave = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", preventLeave);
    return () => window.removeEventListener("beforeunload", preventLeave);
  }, [form]);

  function open(expense: Expense) {
    setError("");
    setNotice("");
    setForm(expense);
  }

  function submit(expense: Expense) {
    setError("");
    startTransition(async () => {
      try {
        const issue = await saveExpenseAction(expense, period);
        if (issue) {
          setError(issue);
          return;
        }
        setForm(null);
        setNotice(expense.version === 0 ? "Расход добавлен." : "Расход сохранён.");
      } catch {
        setError("Нет связи с сервером. Повторите попытку.");
      }
    });
  }

  function remove(expense: Expense) {
    if (!window.confirm(`Удалить расход «${expense.title}»?`)) return;
    setError("");
    setNotice("");
    startTransition(async () => {
      try {
        const issue = await deleteExpenseAction(expense.id, expense.version);
        if (issue) setError(issue);
        else setNotice("Расход удалён.");
      } catch {
        setError("Нет связи с сервером. Повторите попытку.");
      }
    });
  }

  return (
    <div className="crm-panel p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          {total > 0 && <svg viewBox="0 0 36 36" aria-hidden="true" className="h-10 w-10 shrink-0 -rotate-90">
            <circle cx="18" cy="18" r="14" fill="none" stroke="var(--color-mist-deep)" strokeWidth="5" />
            <circle cx="18" cy="18" r="14" fill="none" stroke="var(--color-dark)" strokeWidth="5" strokeLinecap="round"
              pathLength="100" strokeDasharray={`${marketing / total * 100} 100`} opacity={marketing > 0 ? 1 : 0} className="crm-expense-ring" />
          </svg>}
          <div>
            <h2 className="text-base font-semibold text-ink">{form ? form.version === 0 ? "Новый расход" : "Изменить расход" : "Журнал расходов"}</h2>
            <p className="mt-0.5 text-sm text-muted">За месяц <strong className="text-ink">{formatRub(total, true)}</strong><span className="mx-2" aria-hidden="true">·</span>Записей {count}</p>
            <p className="mt-1 text-sm text-muted">Из них маркетинг <strong className="text-ink">{formatRub(marketing, true)}</strong>
              {total > 0 && <span className="ml-1 tabular-nums">· {Math.round(marketing / total * 100)} %</span>}
            </p>
          </div>
        </div>
        {!form ? (
          <button type="button" className={primary} disabled={pending} onClick={() => open({ id: crypto.randomUUID(), date: today.startsWith(period) ? today : monthStart, title: "", amount: "", version: 0 })}>
            <Plus size={16} aria-hidden="true" /> Добавить расход
          </button>
        ) : null}
      </div>

      {error ? <p role="alert" className="mt-2 text-sm text-danger">{error}</p> : null}
      <p role="status" className={notice ? "mt-2 text-sm text-success" : "sr-only"}>{notice}</p>

      {form ? (
        <form className="mt-3 border-t border-line pt-3" onSubmit={(event) => { event.preventDefault(); submit(form); }}>
          <fieldset disabled={pending} className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1.7fr)_minmax(0,0.9fr)_minmax(0,0.8fr)]">
            <label className="min-w-0 text-sm font-medium text-ink">
              За что заплатили
              <input className={field} required maxLength={120} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} />
            </label>
            <label className="min-w-0 text-sm font-medium text-ink">
              Дата оплаты
              <input className={field} type="date" required min={monthStart} max={monthEnd} value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} />
            </label>
            <label className="min-w-0 text-sm font-medium text-ink">
              Сумма, ₽
              <input className={field} required inputMode="decimal" maxLength={24} value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} />
            </label>
          </fieldset>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="submit" className={primary} disabled={pending}>{pending ? "Сохраняем…" : "Сохранить расход"}</button>
            <button type="button" className={secondary} disabled={pending} onClick={() => { setForm(null); setError(""); }}>Отмена</button>
          </div>
        </form>
      ) : expenses.length ? (
        <>
          <ul aria-label="Расходы за месяц" className="mt-2 divide-y divide-line border-t border-line">
            {expenses.map((expense) => (
              <li key={`${expense.campaignId ? "marketing:" : ""}${expense.id}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-0.5 py-1.5 sm:grid-cols-[5.5rem_minmax(0,1fr)_minmax(5rem,auto)_auto] sm:gap-x-3">
                <time dateTime={expense.date} className="text-xs tabular-nums text-muted sm:text-sm">{expense.date.split("-").reverse().join(".")}</time>
                <strong className="col-start-1 row-start-2 truncate text-sm font-medium text-ink sm:col-start-auto sm:row-start-auto" title={expense.title}>
                  {expense.campaignId ? `Маркетинг · ${expense.title}` : expense.title}
                </strong>
                <span className="col-start-2 row-start-1 text-right text-sm font-semibold tabular-nums text-ink sm:col-start-auto sm:row-start-auto">{formatRub(Number(expense.amount), true)}</span>
                {expense.campaignId ? (
                  <Link className={secondary} href={`/admin/marketing?view=payments&month=${period}#ad-payment-${expense.id}`}>В маркетинг</Link>
                ) : <div className="flex justify-end gap-1">
                  <button type="button" disabled={pending} aria-label={`Изменить расход «${expense.title}»`} className="crm-icon-button !min-h-8 !min-w-8" onClick={() => open(expense)}><Pencil size={14} aria-hidden="true" /></button>
                  <button type="button" disabled={pending} aria-label={`Удалить расход «${expense.title}»`} className="crm-icon-button !min-h-8 !min-w-8 text-danger" onClick={() => remove(expense)}><Trash2 size={14} aria-hidden="true" /></button>
                </div>}
              </li>
            ))}
          </ul>
          {pages > 1 ? (
            <nav aria-label="Страницы расходов" className="mt-2 flex flex-wrap items-center justify-end gap-2 border-t border-line pt-2 text-xs text-muted">
              <span>{page} из {pages}</span>
              {page > 1 ? <Link href={financeUrl(period, "expenses", page - 1)} scroll={false} className={secondary}>Назад</Link> : null}
              {page < pages ? <Link href={financeUrl(period, "expenses", page + 1)} scroll={false} className={secondary}>Дальше</Link> : null}
            </nav>
          ) : null}
        </>
      ) : <p className="mt-3 border-t border-line pt-3 text-sm text-muted">Расходов за этот месяц пока нет.</p>}
    </div>
  );
}
