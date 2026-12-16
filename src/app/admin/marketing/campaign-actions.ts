"use server";

import { revalidatePath } from "next/cache";
import { getAdminAccount } from "@/lib/admin/auth";
import { describeDbError } from "@/lib/db";
import { services } from "@/config/services";
import { isUuid } from "@/lib/requests/repository";
import { isPeriod } from "@/lib/sales-plan/period";
import { adPlatforms, adStatuses, adToday, contactTypes, type AdPlatform, type AdStatus, type ContactType } from "@/lib/marketing/campaigns";
import { saveCampaign, saveAdExpense, setCampaignBudget, setRequestCampaign } from "@/lib/marketing/campaign-repository";
import type { ActionState } from "../actions";

const error = (message: string): ActionState => ({ status: "error", message });
const success = (message: string): ActionState => ({ status: "success", message });
const field = (data: FormData, key: string) => String(data.get(key) ?? "").trim();

function date(value: string) {
  return /^20\d{2}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
}
const money = (value: string) => /^\d{1,12}(?:[,.]\d{1,2})?$/.test(value);
const sessionError = "Сессия истекла. Войдите снова.";

function failed(cause: unknown): ActionState {
  console.error("[marketing] save:", describeDbError(cause));
  return error("Не удалось сохранить данные. Проверьте их и повторите.");
}

export async function saveCampaignAction(id: string, revision: number | null, _state: ActionState, data: FormData): Promise<ActionState> {
  if (!(await getAdminAccount())) return error(sessionError);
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
    return success("Кампания сохранена.");
  } catch (cause) {
    return failed(cause);
  }
}

export async function saveBudgetAction(campaign: string, month: string, _state: ActionState, data: FormData): Promise<ActionState> {
  if (!(await getAdminAccount())) return error(sessionError);
  const amount = field(data,"planned");
  if (!isUuid(campaign) || !isPeriod(month) || (amount && !money(amount))) return error("Укажите план в рублях и копейках.");
  try {
    await setCampaignBudget(campaign,month,amount.replace(",",".") || null);
    revalidatePath("/admin/marketing");
    return success("Бюджет сохранён.");
  } catch (cause) {
    return failed(cause);
  }
}

export async function saveExpenseAction(id: string, campaign: string, revision: number | null, _state: ActionState, data: FormData): Promise<ActionState> {
  if (!(await getAdminAccount())) return error(sessionError);
  const month = field(data,"month");
  const paidOn = field(data,"paidOn");
  const amount = field(data,"amount");
  const description = field(data,"description");
  if (!isUuid(id) || !isUuid(campaign) || !isPeriod(month) || !date(paidOn) || paidOn > adToday() || !money(amount) || description.length > 200) {
    return error("Проверьте сумму, дату платежа, месяц размещения и примечание.");
  }
  try {
    if (!(await saveAdExpense(id,campaign,revision,month,paidOn,amount.replace(",","."),description))) {
      return error("Запись изменилась. Обновите страницу и повторите.");
    }
    revalidatePath("/admin/marketing");
    return success("Расход сохранён.");
  } catch (cause) {
    return failed(cause);
  }
}

export async function saveRequestCampaignAction(id: string, _state: ActionState, data: FormData): Promise<ActionState> {
  if (!(await getAdminAccount())) return error(sessionError);
  const selected = field(data,"campaign");
  const contact = field(data,"contact") as ContactType;
  const manual = isUuid(selected);
  if (!isUuid(id) || (!manual && selected !== "auto" && selected !== "exclude") || (manual && !Object.hasOwn(contactTypes,contact))) {
    return error("Выберите кампанию и тип контакта.");
  }
  try {
    await setRequestCampaign(id,selected,manual ? contact : null);
    revalidatePath(`/admin/zayavki/${id}`);
    revalidatePath("/admin/marketing");
    return success("Источник сохранён.");
  } catch (cause) {
    return failed(cause);
  }
}
