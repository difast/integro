"use server";

import { revalidatePath } from "next/cache";
import { salesPath } from "@/lib/sales-workflow/repository";
import { ownerActionMessage } from "@/lib/admin/access";
import { getAdminAccount } from "@/lib/admin/auth";
import { describeDbError } from "@/lib/db";
import { services } from "@/config/services";
import { isUuid } from "@/lib/requests/repository";
import { isPeriod, periodLabel } from "@/lib/sales-plan/period";
import { parseMoneyValue } from "@/lib/sales-plan/calc";
import { adExpenseKinds, adPlatforms, adStatuses, adToday, contactTypes, type AdExpenseKind, type AdPlatform, type AdStatus, type ContactType } from "@/lib/marketing/campaigns";
import { deleteAdExpense, deleteCampaign, deleteCampaignBudget, saveCampaign, saveAdExpense, setCampaignBudget, setRequestCampaign } from "@/lib/marketing/campaign-repository";
import { deleteStandaloneMarketingLink } from "@/lib/marketing/repository";
import type { ActionState } from "../actions";

const error = (message: string): ActionState => ({ status: "error", message });
const success = (message: string): ActionState => ({ status: "success", message });
const field = (data: FormData, key: string) => String(data.get(key) ?? "").trim();

function date(value: string) {
  return /^20\d{2}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
}
const sessionError = ownerActionMessage;

export type MarketingDeletion =
  | { kind: "campaign" | "expense"; id: string; revision: number }
  | { kind: "budget"; id: string; month: string; amount: number }
  | { kind: "link"; id: number };

export async function deleteMarketingAction(target: MarketingDeletion): Promise<ActionState> {
  if (await getAdminAccount() !== "primary") return error(sessionError);
  try {
    let deleted = false;
    if (target.kind === "link") {
      if (Number.isSafeInteger(target.id) && target.id > 0) deleted = await deleteStandaloneMarketingLink(target.id);
    } else if (isUuid(target.id)) {
      if (target.kind === "budget") {
        if (isPeriod(target.month) && Number.isFinite(target.amount) && target.amount >= 0) {
          deleted = await deleteCampaignBudget(target.id, target.month, target.amount);
        }
      } else if (Number.isSafeInteger(target.revision) && target.revision > 0) {
        deleted = target.kind === "campaign"
          ? await deleteCampaign(target.id, target.revision)
          : await deleteAdExpense(target.id, target.revision);
      }
    }
    if (!deleted) return error("Запись изменилась или уже удалена. Обновите страницу.");
    revalidatePath("/admin/marketing");
    if (target.kind === "campaign" || target.kind === "expense") {
      revalidatePath("/admin/plan-prodazh");
      revalidatePath("/admin/analitika");
    }
    if (target.kind === "campaign") {
      revalidatePath("/admin/zayavki/[id]", "page");
      revalidatePath(`${salesPath}/[id]`, "page");
    }
    return success("Запись удалена.");
  } catch (cause) {
    console.error("[marketing] delete:", describeDbError(cause));
    return error("Не удалось удалить запись. Попробуйте ещё раз.");
  }
}

function failed(cause: unknown): ActionState {
  console.error("[marketing] save:", describeDbError(cause));
  return error("Не удалось сохранить данные. Проверьте их и повторите.");
}

export async function saveCampaignAction(id: string, revision: number | null, _state: ActionState, data: FormData): Promise<ActionState> {
  if (await getAdminAccount() !== "primary") return error(sessionError);
  const autoRevision = data.get("autoSaveRevision");
  if (autoRevision !== null) {
    if (revision === null || typeof autoRevision !== "string" || !/^[1-9]\d*$/.test(autoRevision) ||
        !Number.isSafeInteger(Number(autoRevision))) return error("Некорректная версия кампании.");
    revision = Number(autoRevision);
  }
  const title = field(data,"title");
  const platform = field(data,"platform") as AdPlatform;
  const status = field(data,"status") as AdStatus;
  const service = field(data,"service");
  const starts = field(data,"starts");
  const ends = field(data,"ends") || null;
  const placement = field(data,"placement");
  const publication = field(data,"publication") || null;
  const published = field(data,"published") || null;
  if (!isUuid(id) || !title || title.length > 100 || !Object.hasOwn(adPlatforms,platform) || !Object.hasOwn(adStatuses,status) ||
      (service && !services.some(item => item.slug === service)) || placement.length > 160) return error("Проверьте название, площадку, статус и услугу.");
  if (!date(starts) || (ends && (!date(ends) || ends < starts)) || (published && !date(published))) return error("Проверьте даты размещения и публикации.");
  if (publication) {
    try {
      const url = new URL(publication);
      if (!["http:","https:"].includes(url.protocol) || url.username || url.password || publication.length > 1500) throw new Error();
    } catch {
      return error("Укажите полный адрес объявления или публикации.");
    }
  }
  try {
    const saved = await saveCampaign(id,revision,{
      title,platform,status,service,starts_on:starts,ends_on:ends,placement,publication_url:publication,published_on:published,
    },service ? `/uslugi/${service}` : "/");
    if (!saved) return error("Кампания изменилась. Обновите страницу и повторите.");
    revalidatePath("/admin/marketing");
    revalidatePath("/admin/zayavki/[id]", "page");
    revalidatePath(`${salesPath}/[id]`, "page");
    return { ...success("Кампания сохранена."), revision: revision === null ? undefined : String(revision + 1) };
  } catch (cause) {
    return failed(cause);
  }
}

export async function saveBudgetAction(campaign: string, month: string, _state: ActionState, data: FormData): Promise<ActionState> {
  if (await getAdminAccount() !== "primary") return error(sessionError);
  const amount = parseMoneyValue(field(data,"planned"));
  if (!isUuid(campaign) || !isPeriod(month) || !amount.ok) return error("Укажите план в рублях и копейках.");
  try {
    await setCampaignBudget(campaign,month,amount.value?.toFixed(2) ?? null);
    revalidatePath("/admin/marketing");
    return success("Бюджет сохранён.");
  } catch (cause) {
    return failed(cause);
  }
}

export async function saveExpenseAction(id: string, fixedCampaign: string | null, revision: number | null, _state: ActionState, data: FormData): Promise<ActionState> {
  if (await getAdminAccount() !== "primary") return error(sessionError);
  const campaign = fixedCampaign ?? field(data,"campaign");
  const paidOn = field(data,"paidOn");
  const month = field(data,"month") || paidOn.slice(0, 7);
  const amount = parseMoneyValue(field(data,"amount"));
  const description = field(data,"description");
  const kind = (field(data, "kind") || "other") as AdExpenseKind;
  if (!isUuid(id) || !isUuid(campaign)) return error("Выберите рекламную кампанию.");
  if (!amount.ok || amount.value === null || amount.value <= 0) return error("Введите сумму оплаты больше нуля, например 3 500,50.");
  if (!date(paidOn) || paidOn > adToday()) return error("Укажите дату оплаты. Она не должна быть позже сегодняшней.");
  if (!Object.hasOwn(adExpenseKinds, kind)) return error("Выберите вид оплаты.");
  if (!isPeriod(month) || description.length > 200) return error("Проверьте месяц размещения и примечание.");
  try {
    if (!(await saveAdExpense(id,campaign,revision,month,paidOn,amount.value.toFixed(2),description,kind))) {
      return error("Не удалось записать оплату. Проверьте кампанию и вид оплаты или обновите страницу.");
    }
    revalidatePath("/admin/marketing");
    revalidatePath("/admin/plan-prodazh");
    revalidatePath("/admin/analitika");
    return success(`Оплата учтена. Отчётный месяц — ${periodLabel(paidOn.slice(0, 7)).toLowerCase()}.`);
  } catch (cause) {
    return failed(cause);
  }
}

export async function saveRequestCampaignAction(id: string, _state: ActionState, data: FormData): Promise<ActionState> {
  if (await getAdminAccount() !== "primary") return error(sessionError);
  const selected = field(data,"campaign");
  const contact = field(data,"contact") as ContactType;
  const manual = isUuid(selected);
  if (!isUuid(id) || (!manual && selected !== "auto" && selected !== "exclude") || (manual && !Object.hasOwn(contactTypes,contact))) {
    return error("Выберите кампанию и тип контакта.");
  }
  try {
    await setRequestCampaign(id,selected,manual ? contact : null);
    revalidatePath(`/admin/zayavki/${id}`);
    revalidatePath(`${salesPath}/${id}`);
    revalidatePath("/admin/marketing");
    return success("Источник сохранён.");
  } catch (cause) {
    return failed(cause);
  }
}
