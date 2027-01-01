"use server";

import { ownerActionMessage } from "@/lib/admin/access";
import { revalidatePath } from "next/cache";
import { isOwner } from "@/lib/admin/auth";
import type { ActionState } from "@/app/admin/actions";
import { describeDbError } from "@/lib/db";
import { NUMBER_FIELDS, parseMoneyValue, parsers, type FactSource, type NumberField, type PlanInput } from "@/lib/sales-plan/calc";
import { isPeriod } from "@/lib/sales-plan/period";
import {
  deletePlan,
  listDirections,
  savePlans,
  saveMonthlyRevenuePlan,
  type PlanChange,
  type PlanRecord,
  type PlanValues,
} from "@/lib/sales-plan/repository";

/** Запись плана для клиента (дата — строкой, чтобы пройти сериализацию серверного действия). */
export type PlanSnapshot = { input: PlanInput; version: number; updatedAt: string };

export type SavePlanResult =
  | { status: "saved"; saved: Record<string, PlanSnapshot> }
  | { status: "conflict"; conflicts: Record<string, PlanSnapshot | null> }
  | { status: "invalid"; errors: Record<string, Partial<Record<NumberField, string>>> }
  | { status: "error"; message: string };

export type ResetPlanResult = { status: "deleted" } | { status: "conflict" } | { status: "error"; message: string };

const toSnapshot = (r: PlanRecord): PlanSnapshot => ({ input: r.input, version: r.version, updatedAt: r.updatedAt.toISOString() });
const isSource = (v: unknown): v is FactSource => v === "auto" || v === "manual";

/** Сохранение значений месяца по направлениям. Числа проверяются здесь заново — клиентской проверке не доверяем. */
export async function savePlanAction(payload: {
  period: string;
  rows: { directionId: string; version: number | null; input: PlanInput }[];
}): Promise<SavePlanResult> {
  if (!(await isOwner())) return { status: "error", message: ownerActionMessage };
  if (!payload || !isPeriod(payload.period) || !Array.isArray(payload.rows) || payload.rows.length === 0 || payload.rows.length > 20) {
    return { status: "error", message: "Некорректные данные запроса." };
  }
  try {
    const known = new Set((await listDirections()).map((d) => d.id));
    const seen = new Set<string>();
    const changes: PlanChange[] = [];
    const errors: Record<string, Partial<Record<NumberField, string>>> = {};
    for (const row of payload.rows) {
      const input = row?.input;
      if (!row || !known.has(row.directionId) || seen.has(row.directionId) || !input) return { status: "error", message: "Некорректные данные запроса." };
      if (row.version !== null && !(Number.isInteger(row.version) && row.version > 0)) return { status: "error", message: "Некорректные данные запроса." };
      if (!isSource(input.revenueSource) || !isSource(input.salesSource) || !isSource(input.leadsSource)) return { status: "error", message: "Некорректные данные запроса." };
      seen.add(row.directionId);
      const values: Partial<PlanValues> = { revenueSource: input.revenueSource, salesSource: input.salesSource, leadsSource: input.leadsSource };
      for (const field of NUMBER_FIELDS) {
        const raw = input[field];
        if (raw !== null && typeof raw !== "string") return { status: "error", message: "Некорректные данные запроса." };
        const parsed = parsers[field](raw);
        if (parsed.ok) values[field] = parsed.value;
        else (errors[row.directionId] ??= {})[field] = parsed.error;
      }
      changes.push({ directionId: row.directionId, version: row.version, values: values as PlanValues });
    }
    if (Object.keys(errors).length) return { status: "invalid", errors };

    const result = await savePlans(payload.period, changes);
    revalidatePath("/admin/plan-prodazh");
    revalidatePath("/admin/analitika");
    if (!result.ok) {
      return { status: "conflict", conflicts: Object.fromEntries(Object.entries(result.conflicts).map(([id, r]) => [id, r ? toSnapshot(r) : null])) };
    }
    return { status: "saved", saved: Object.fromEntries(Object.entries(result.saved).map(([id, r]) => [id, toSnapshot(r)])) };
  } catch (error) {
    console.error("[admin] sales plan save failed:", describeDbError(error));
    return { status: "error", message: "Не удалось сохранить: ошибка сервера или базы данных. Значения остались на странице — повторите попытку." };
  }
}

/** Сброс всех значений месяца по направлению (удаление записи). */
export async function resetPlanAction(payload: { period: string; directionId: string; version: number }): Promise<ResetPlanResult> {
  if (!(await isOwner())) return { status: "error", message: ownerActionMessage };
  if (!payload || !isPeriod(payload.period) || typeof payload.directionId !== "string" || !Number.isInteger(payload.version)) {
    return { status: "error", message: "Некорректные данные запроса." };
  }
  try {
    const ok = await deletePlan(payload.period, payload.directionId, payload.version);
    revalidatePath("/admin/plan-prodazh");
    revalidatePath("/admin/analitika");
    return ok ? { status: "deleted" } : { status: "conflict" };
  } catch (error) {
    console.error("[admin] sales plan reset failed:", describeDbError(error));
    return { status: "error", message: "Не удалось сбросить значения. Повторите попытку." };
  }
}


export async function saveOverallRevenuePlan(period: string, data: FormData): Promise<ActionState> {
  if (!(await isOwner())) return { status: "error", message: ownerActionMessage };
  const amount = data.get("monthlyRevenue");
  const revision = data.get("autoSaveRevision");
  if (!isPeriod(period) || typeof amount !== "string" || typeof revision !== "string" ||
      !/^\d+$/.test(revision) || !Number.isSafeInteger(Number(revision))) {
    return { status: "error", message: "Проверьте месяц и обновите страницу." };
  }
  const parsed = parseMoneyValue(amount);
  if (!parsed.ok) return { status: "error", message: parsed.error };
  try {
    const nextVersion = await saveMonthlyRevenuePlan(period, parsed.value, Number(revision));
    if (nextVersion === null) return { status: "error", message: "План изменился в другом окне. Обновите страницу." };
    revalidatePath("/admin/plan-prodazh");
    revalidatePath("/admin/analitika");
    return { status: "success", revision: String(nextVersion), message: "План выручки сохранён." };
  } catch (error) {
    console.error("[admin] monthly revenue plan save failed:", describeDbError(error));
    return { status: "error", message: "Не удалось сохранить план. Повторите попытку." };
  }
}
