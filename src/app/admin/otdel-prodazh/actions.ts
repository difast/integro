"use server";

import { revalidatePath } from "next/cache";
import { ownerActionMessage } from "@/lib/admin/access";
import { getAdminAccount } from "@/lib/admin/auth";
import { adminAccountEnabled } from "@/lib/admin/password";
import { describeDbError, query } from "@/lib/db";
import { moscowToday } from "@/lib/analytics/filters";
import { parseDate, parseMoney } from "@/lib/requests/parse";
import { CURRENCIES } from "@/lib/requests/funnel";
import { isUuid } from "@/lib/requests/repository";
import { isPeriod, periodToDate } from "@/lib/sales-plan/period";
import { parseCalendar, readLocalTime } from "@/lib/sales-workflow/calendar";
import { fillProposal, getSalesDocument, isProposalId } from "@/lib/sales-workflow/document";
import { isSalesAccount, isSalesStage, salesFields, salesLoss, type SalesAccount, type SalesDetails } from "@/lib/sales-workflow/rules";
import { completeTask, handoffDecision, markProposalSent, openSalesDeal, recordSalesPayment, registerContact, resubmitHandoff,
  SalesError, salesPath, saveSalesCalendar, saveSalesDeal, scheduleQuote, storeProposal } from "@/lib/sales-workflow/repository";

export type SalesActionState = { error?: string; success?: string; proposal?: number };
const value = (data: FormData, key: string, max: number) => {
  const raw = data.get(key);
  if (typeof raw !== "string") return "";
  const text = raw.trim();
  if (text.length > max || text.includes("\0")) throw new SalesError("Одно из полей превышает допустимую длину или содержит недопустимые знаки.");
  return text;
};
function required(text: string, message: string) {
  if (!text) throw new SalesError(message);
  return text;
}
function deadline(data: FormData, key = "nextAt") {
  const date = readLocalTime(data.get(key));
  if (!date && value(data, key, 16)) throw new SalesError("Проверьте дату и время.");
  return date;
}
function account(text: string) {
  if (!text) return null;
  if (!isSalesAccount(text) || !adminAccountEnabled(text)) throw new SalesError("Выбранная учётная запись недоступна.");
  return text;
}
async function perform(id: string | null, run: (actor: SalesAccount) => Promise<SalesActionState | void>): Promise<SalesActionState> {
  const actor = await getAdminAccount();
  if (!actor) return { error: "Сессия истекла. Войдите в CRM снова." };
  if (actor !== "primary") return { error: ownerActionMessage };
  if (id !== null && !isUuid(id)) return { error: "Заявка не найдена." };
  try {
    const result = await run(actor);
    revalidatePath(salesPath);
    if (id) {
      revalidatePath(salesPath + "/" + id);
      revalidatePath("/admin/zayavki/" + id);
      revalidatePath("/admin/rassylki");
      revalidatePath("/admin/plan-prodazh");
      revalidatePath("/admin/analitika");
      revalidatePath("/admin");
    }
    return result ?? { success: "Сохранено." };
  } catch (error) {
    if (error instanceof SalesError) return { error: error.message };
    console.error("[sales] operation failed:", describeDbError(error));
    return { error: "Не удалось сохранить изменения. Повторите попытку." };
  }
}

export async function openDealAction(id: string) {
  return perform(id, actor => openSalesDeal(id, actor));
}

export async function saveDealAction(id: string, _prev: SalesActionState, data: FormData) {
  return perform(id, async actor => {
    const stage = data.get("stage");
    const revision = Number(data.get("revision"));
    if (!isSalesStage(stage) || !Number.isSafeInteger(revision) || revision < 1) throw new SalesError("Обновите карточку сделки.");
    const detail = Object.fromEntries(Object.entries(salesFields).map(([k, [, max]]) => [k, value(data, k, max)])) as SalesDetails;
    if (detail.clientType && !["person", "company"].includes(detail.clientType)) throw new SalesError("Проверьте тип клиента.");
    const related = value(data, "related", 36) || null;
    const relation = value(data, "relation", 15);
    if (related && (!isUuid(related) || !["duplicate", "new_task"].includes(relation))) throw new SalesError("Выберите вид связи и заявку.");
    const lossReason = value(data, "lossReason", 100);
    if (lossReason && !(salesLoss as readonly string[]).includes(lossReason)) throw new SalesError("Проверьте причину отказа.");
    await saveSalesDeal(id, actor, {
      detail, stage, revision, responsible: account(value(data, "responsible", 12)), coordinator: account(value(data, "coordinator", 12)),
      nextAt: deadline(data), nextAction: value(data, "nextAction", 300), lossReason,
      lossComment: value(data, "lossComment", 500), exception: value(data, "exception", 1000),
      noContact: data.has("noContact"), managerLoss: data.has("managerLoss"), related,
      relation: !related ? null : relation as "duplicate" | "new_task",
    });
  });
}

export async function contactAction(id: string, _prev: SalesActionState, data: FormData) {
  return perform(id, async actor => {
    const outcome = data.get("outcome");
    if (outcome !== "no_answer" && outcome !== "reached") throw new SalesError("Выберите результат контакта.");
    await registerContact(id, actor, outcome, required(value(data, "note", 1000), "Опишите итог контакта."));
  });
}

export async function taskAction(id: string, key: string, _prev: SalesActionState, data: FormData) {
  return perform(id, actor => completeTask(id, actor, key, required(value(data, "note", 1000), "Зафиксируйте результат задачи.")));
}

export async function quoteTaskAction(id: string, _prev: SalesActionState, data: FormData) {
  return perform(id, actor => scheduleQuote(id, actor, data.get("kind") === "complex", deadline(data)));
}

export async function handoffAction(id: string, _prev: SalesActionState, data: FormData) {
  return perform(id, async actor => {
    switch (data.get("decision")) {
      case "accept": await handoffDecision(id, actor, true, ""); break;
      case "return": await handoffDecision(id, actor, false, required(value(data, "note", 1000), "Укажите, что нужно уточнить.")); break;
      case "again": await resubmitHandoff(id, actor); break;
      default: throw new SalesError("Выберите действие.");
    }
  });
}

export async function saveProposalAction(id: string, _prev: SalesActionState, data: FormData) {
  return perform(id, async actor => {
    const key = data.get("template");
    if (!isProposalId(key)) throw new SalesError("Выберите шаблон КП.");
    const template = (await getSalesDocument()).templates.find(t => t.id === key);
    if (!template) throw new SalesError("Шаблон не найден.");
    const fields = Object.fromEntries(template.variables.map((field, i) => [field, value(data, "variable" + i, 1500)]));
    const version = await storeProposal(id, actor, key, fields, fillProposal(template.text, fields), Object.values(fields).every(Boolean));
    return { success: `Версия КП № ${version} сохранена.`, proposal: version };
  });
}

export async function sentProposalAction(id: string, version: number, _prev: SalesActionState, data: FormData) {
  return perform(id, async actor => {
    if (!data.has("confirmed") || !Number.isSafeInteger(version) || version < 1) throw new SalesError("Подтвердите, что отправили именно эту версию.");
    await markProposalSent(id, actor, version, required(value(data, "channel", 80), "Укажите канал отправки."), deadline(data), deadline(data, "sentAt"));
  });
}

export async function calendarAction(_prev: SalesActionState, data: FormData) {
  return perform(null, async () => {
    const calendar = parseCalendar(data);
    if (!calendar) throw new SalesError("Проверьте график и сроки.");
    await saveSalesCalendar(calendar);
  });
}

export async function reconciliationAction(_prev: SalesActionState, data: FormData) {
  return perform(null, async () => {
    const month = data.get("month");
    const counts = ["found", "registered"].map(field => value(data, field, 7));
    const [found, registered] = counts.map(Number) as [number, number];
    if (!isPeriod(month) || counts.some(n => !/^\d+$/.test(n)) || registered > found) throw new SalesError("Проверьте месяц и число обращений.");
    await query(`INSERT INTO sales_reconciliation(month,found,registered) VALUES ($1,$2,$3)
      ON CONFLICT (month) DO UPDATE SET found=excluded.found,registered=excluded.registered,updated_at=now()`, [periodToDate(month), found, registered]);
  });
}

export async function salesRevenueAction(_prev: SalesActionState, data: FormData) {
  return perform(null, async () => {
    const date = parseDate(data.get("recognizedOn"));
    const amount = parseMoney(data.get("amount"));
    const currency = value(data, "currency", 3);
    if (!date || date === "bad" || !amount || amount === "bad" || Number(amount) <= 0 ||
        !(CURRENCIES as readonly string[]).includes(currency)) throw new SalesError("Проверьте дату, сумму и валюту выручки.");
    const reference = required(value(data, "reference", 120), "Укажите идентификатор операции по данным учёта.");
    await query(`INSERT INTO sales_revenue(reference,recognized_on,amount,currency) VALUES ($1,$2,$3,$4)
      ON CONFLICT(reference) DO UPDATE SET recognized_on=excluded.recognized_on,amount=excluded.amount,currency=excluded.currency,updated_at=now()`,
    [reference, date, amount, currency]);
  });
}


export async function recordPaymentAction(id: string, _prev: SalesActionState, data: FormData) {
  return perform(id, async actor => {
    const date = parseDate(data.get("paidOn"));
    const amount = parseMoney(data.get("amount"));
    const reference = required(value(data, "reference", 100), "Укажите идентификатор платёжной операции.");
    if (!date || date === "bad" || date > moscowToday() || !amount || amount === "bad" || Number(amount) <= 0 ||
        reference.startsWith("@") || !data.has("verified")) throw new SalesError("Проверьте дату, сумму и подтверждение по данным учёта.");
    await recordSalesPayment(id, actor, {date, amount, reference});
  });
}
