"use server";

import { ownerActionMessage } from "@/lib/admin/access";
import { revalidatePath } from "next/cache";
import { isOwner } from "@/lib/admin/auth";
import { describeDbError } from "@/lib/db";
import { parseDate } from "@/lib/requests/parse";
import { parseMoneyValue } from "@/lib/sales-plan/calc";
import { deleteExpense, saveExpense, type Expense } from "@/lib/sales-plan/expenses";

const isId = (value: unknown) => typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const conflict = "Расход уже изменён или удалён. Обновите страницу и проверьте запись.";

export async function saveExpenseAction(input: Expense, period: string): Promise<string | null> {
  if (!(await isOwner())) return ownerActionMessage;
  if (!input || !isId(input.id) || !Number.isSafeInteger(input.version) || input.version < 0) return "Некорректная запись.";
  const date = parseDate(input.date);
  if (!date || date === "bad" || date.slice(0, 7) !== period) return "Укажите дату оплаты в выбранном месяце.";
  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (!title || title.length > 120 || title.includes("\0")) return "Введите название расхода длиной до 120 символов.";
  const amount = parseMoneyValue(typeof input.amount === "string" ? input.amount : "");
  if (!amount.ok) return amount.error;
  if (amount.value === null || amount.value <= 0) return "Введите сумму больше нуля.";

  try {
    if (!(await saveExpense({ id: input.id, version: input.version, date, title, amount: amount.value.toFixed(2) }))) return conflict;
    revalidatePath("/admin/plan-prodazh");
    revalidatePath("/admin/analitika");
    return null;
  } catch (error) {
    console.error("[admin] failed to save expense:", describeDbError(error));
    return "Не удалось сохранить расход. Повторите попытку.";
  }
}

export async function deleteExpenseAction(id: string, version: number): Promise<string | null> {
  if (!(await isOwner())) return ownerActionMessage;
  if (!isId(id) || !Number.isSafeInteger(version) || version < 1) return "Некорректная запись.";
  try {
    if (!(await deleteExpense(id, version))) return conflict;
    revalidatePath("/admin/plan-prodazh");
    revalidatePath("/admin/analitika");
    return null;
  } catch (error) {
    console.error("[admin] failed to delete expense:", describeDbError(error));
    return "Не удалось удалить расход. Повторите попытку.";
  }
}
