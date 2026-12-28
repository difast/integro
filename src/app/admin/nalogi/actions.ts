"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { ownerActionMessage } from "@/lib/admin/access";
import { getAdminAccount } from "@/lib/admin/auth";
import { describeDbError, query } from "@/lib/db";
import { evaluateFormula, defaultFormulas, rateFields, inputFields, type FormulaName, type TaxInputs, type TaxRates } from "@/lib/tax-calendar/calculation";
import { isTaxDate, taxDate, taxPath } from "@/lib/tax-calendar/model";
import { importTaxCalendar } from "@/lib/tax-calendar/repository";
import { supersededReport } from "@/lib/tax-calendar/sources";
import type { ActionState } from "../actions";

const ok = (message: string): ActionState => ({ status: "success", message });
const error = (message: string): ActionState => ({ status: "error", message });
const unavailable = () => error(ownerActionMessage);
const changed = () => error("Данные обновились в другой вкладке. Обновите страницу и повторите.");
const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value.trim() : "";
};

function number(value: string, label: string, max = 1e11, digits = 2) {
  if (!value) return null;
  const normalized = value.replace(",", ".");
  if (!new RegExp(`^\\d+(?:\\.\\d{1,${digits}})?$`).test(normalized) || Number(normalized) > max) {
    throw new Error(`Проверьте поле «${label}».`);
  }
  return Number(normalized);
}

function date(value: string, label: string) {
  if (!value) return null;
  if (!isTaxDate(value)) throw new Error(`Проверьте дату «${label}».`);
  return value;
}

function parseInputs(form: FormData): TaxInputs {
  const inputs: TaxInputs = {};
  for (const [name, label] of Object.entries(inputFields)) {
    const key = name as keyof typeof inputFields;
    const value = number(text(form, key), label);
    if (value !== null) inputs[key] = value;
  }
  const values = (key: string) => form.getAll(key).map(value => typeof value === "string" ? value.trim() : "");
  const before = values("personYtd");
  const monthly = values("personBase");
  const days = values("personDays");
  if (before.length > 100 || before.length !== monthly.length || before.length !== days.length) {
    throw new Error("Проверьте список застрахованных. Можно указать до 100 человек за период.");
  }
  const people = before.flatMap((prior, index) => {
    if (!prior && !monthly[index] && !days[index]) return [];
    const ytd = number(prior, "База до начала месяца");
    const base = number(monthly[index]!, "База за месяц");
    const directorDays = number(days[index]!, "Дни полномочий директора", 31);
    if (ytd === null || base === null || (directorDays !== null && !Number.isInteger(directorDays))) {
      throw new Error(`Проверьте данные для застрахованного ${index + 1}. Укажите обе базы и целое число дней для директора.`);
    }
    return [{ ytd, base, directorDays }];
  });
  if (people.length) inputs.people = people;
  return inputs;
}

function refresh() {
  revalidatePath(taxPath);
  revalidatePath("/admin/plan-prodazh");
}

export async function reimportTaxAction(): Promise<ActionState> {
  if (await getAdminAccount() !== "primary") return unavailable();
  try {
    await importTaxCalendar();
    refresh();
    return ok("Календарь обновлён. Повторных событий нет.");
  } catch (cause) {
    console.error("[tax] import:", describeDbError(cause));
    return error("Календарь не удалось импортировать.");
  }
}

export async function addTaxEventAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const actor = await getAdminAccount();
  if (actor !== "primary") return unavailable();
  const title = text(form, "title");
  const period = text(form, "period");
  const due = text(form, "due");
  const kind = text(form, "kind");
  const agency = text(form, "agency");
  if (!title || title.length > 160 || !agency || agency.length > 40 || !/^202[67](?:-(?:0[1-9]|1[0-2]|Q[1-4]))?$/.test(period) ||
      !isTaxDate(due) || !["payment","report","notice"].includes(kind)) return error("Проверьте название, ведомство, период, срок и тип.");
  try {
    await query(
      `INSERT INTO tax_obligations (id,code,period,source_due,kind,agency,condition,title,formula,actor)
       VALUES ($1,'manual',$2,$3,$4,$5,'manual',$6,$7,$8)`,
      [`manual:${randomUUID()}`,period,due,kind,agency,title,kind === "payment" ? "manual" : null,actor],
    );
    refresh();
    return ok("Обязательство добавлено для проверки.");
  } catch (cause) {
    console.error("[tax] add:", describeDbError(cause));
    return error("Обязательство не сохранено.");
  }
}

export async function saveTaxEventAction(id: string, revision: number, _prev: ActionState, form: FormData): Promise<ActionState> {
  const actor = await getAdminAccount();
  if (actor !== "primary") return unavailable();
  const applicability = text(form, "applicability");
  const execution = text(form, "execution");
  const deadlineSource = text(form, "deadlineSource") || null;
  const evidence = text(form, "evidence") || null;
  if (!["unknown","applies","excluded"].includes(applicability) || !["unknown","open","paid","filed"].includes(execution)) return error("Проверьте применимость и исполнение.");
  if ((deadlineSource?.length ?? 0) > 500 || (evidence?.length ?? 0) > 700) return error("Сократите ссылку на источник или основание сверки.");

  let details;
  try {
    details = {
      due: date(text(form, "due"), "Уточнённый срок"),
      checked: date(text(form, "checked"), "Дата сверки"),
      executed: date(text(form, "executed"), "Дата платежа или сдачи"),
      plan: number(text(form, "plan"), "План вручную"),
      actual: number(text(form, "actual"), "Фактически уплачено"),
      debt: number(text(form, "debt"), "Подтверждённый остаток"),
      inputs: parseInputs(form),
    };
  } catch (cause) {
    return error((cause as Error).message);
  }
  const { due, checked, executed, plan, actual, debt, inputs } = details;
  const today = taxDate();
  if ((checked && checked > today) || (executed && executed > today)) return error("Дата сверки и дата исполнения не могут быть в будущем.");
  if (applicability === "excluded" && !evidence) return error("Укажите основание, по которому обязательство не применимо.");
  if (execution !== "unknown" && (applicability !== "applies" || !checked || !evidence)) {
    return error("Для фиксации исполнения подтвердите применимость, укажите дату и основание сверки.");
  }
  if ((execution === "paid" || execution === "filed" || actual !== null) && (!executed || execution === "unknown" || (checked && executed > checked))) {
    return error("Укажите дату исполнения не позднее даты сверки.");
  }
  if (execution === "paid" && actual === null) return error("Укажите подтверждённую сумму оплаты.");
  try {
    const [event] = await query<{ kind: string; source_due: string; condition: string; period: string }>(
      "SELECT kind,source_due::text,condition,period FROM tax_obligations WHERE id=$1 AND revision=$2", [id, revision],
    );
    if (!event) return changed();
    if (event.condition === supersededReport && applicability !== "excluded") {
      return error("За периоды с 2027 года раздел 2 ЕФС-1 по травматизму заменён отчётностью в ФНС.");
    }
    if ((execution === "paid" && event.kind !== "payment") || (execution === "filed" && event.kind === "payment") ||
        (event.kind !== "payment" && (actual !== null || debt !== null || (event.kind === "report" && plan !== null)))) {
      return error("Этот тип исполнения или суммы не подходит для обязательства.");
    }
    if (debt !== null && (!debt || execution !== "open" || !deadlineSource || !checked || checked <= (due ?? event.source_due))) {
      return error("Для долга укажите положительный остаток по сверке после подтверждённого срока. Исполнение должно оставаться открытым.");
    }
    const daysInMonth = new Date(Date.UTC(Number(event.period.slice(0,4)), Number(event.period.slice(5,7)), 0)).getUTCDate();
    if (inputs.people?.some(person => person.directorDays !== null && !(person.directorDays <= daysInMonth))) {
      return error("Дней полномочий больше, чем календарных дней в периоде.");
    }
    const saved = await query(
      `UPDATE tax_obligations SET due_override=$3,deadline_source=$4,applicability=$5,execution=$6,
        execution_evidence=$7,checked_on=$8,executed_on=$9,plan_amount=$10,actual_amount=$11,debt_amount=$12,
        inputs=$13,actor=$14,revision=revision+1,updated_at=now() WHERE id=$1 AND revision=$2 RETURNING id`,
      [id,revision,due,deadlineSource,applicability,execution,evidence,checked,executed,plan,actual,debt,JSON.stringify(inputs),actor],
    );
    if (!saved.length) return changed();
    refresh();
    return ok("Обязательство сохранено.");
  } catch (cause) {
    console.error("[tax] save:", describeDbError(cause));
    return error("Обязательство не сохранено.");
  }
}

export async function saveTaxSettingsAction(year: string, revision: number, _prev: ActionState, form: FormData): Promise<ActionState> {
  if (await getAdminAccount() !== "primary") return unavailable();
  if (year !== "2026" && year !== "2027") return error("Выберите 2026 или 2027 год.");
  const basis = text(form, "basis") || null;
  if ((basis?.length ?? 0) > 700) return error("Сократите описание основания для ставок.");
  const formulas: Partial<Record<FormulaName, string>> = {};
  const rates: TaxRates = {};
  try {
    for (const [key, [label, max]] of Object.entries(rateFields)) {
      const percent = max === 1;
      const value = number(text(form, key), label, percent ? 100 : max, percent ? 4 : 2);
      rates[key as keyof TaxRates] = value === null ? null : percent ? value / 100 : value;
    }
    for (const key of Object.keys(defaultFormulas) as FormulaName[]) {
      const expression = text(form, key);
      if (!expression) continue;
      evaluateFormula(expression, {});
      formulas[key] = expression;
    }
  } catch (cause) {
    return error((cause as Error).message);
  }
  try {
    const value = JSON.stringify({ rates, formulas, basis, revision: revision + 1 });
    const rows = revision === 0
      ? await query("INSERT INTO app_settings (key,value) VALUES ($1,$2) ON CONFLICT (key) DO NOTHING RETURNING key", [`tax_settings:${year}`,value])
      : await query("UPDATE app_settings SET value=$2, updated_at=now() WHERE key=$1 AND value->>'revision'=$3 RETURNING key",
        [`tax_settings:${year}`,value,String(revision)]);
    if (!rows.length) return changed();
    refresh();
    return ok(basis ? "Подтверждённые настройки сохранены." : "Черновик сохранён. Ставки включатся после указания основания.");
  } catch (cause) {
    console.error("[tax] settings:", describeDbError(cause));
    return error("Настройки не сохранены.");
  }
}
