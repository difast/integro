"use server";

import { ownerActionMessage } from "@/lib/admin/access";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isOwner } from "@/lib/admin/auth";
import { describeDbError } from "@/lib/db";
import { contractorFields, type ContractorFields } from "@/lib/contractors/fields";
import { archiveContractor, saveContractor } from "@/lib/contractors/repository";
import { isUuid } from "@/lib/requests/repository";

export type ContractorActionState = { error?: string; values?: ContractorFields; revision?: string };
const path = "/admin/ispolniteli";
const conflict = "Карточка уже изменена в другом окне. Обновите страницу, чтобы увидеть актуальные данные.";
const sessionExpired = ownerActionMessage;

export async function saveContractorAction(
  id: string, version: number | null, _previous: ContractorActionState, data: FormData,
): Promise<ContractorActionState> {
  if (!(await isOwner())) return { error: sessionExpired };
  if (!isUuid(id) || (version !== null && (!Number.isSafeInteger(version) || version < 1))) return { error: "Карточка недоступна." };
  const revision = data.get("autoSaveRevision");
  if (revision !== null) {
    if (version === null || typeof revision !== "string" || !/^[1-9]\d*$/.test(revision) ||
        !Number.isSafeInteger(Number(revision))) return { error: "Некорректная версия карточки." };
    version = Number(revision);
  }
  const keys = Object.keys(contractorFields) as (keyof ContractorFields)[];
  const values = Object.fromEntries(keys.map((key) => {
    const value = data.get(key);
    return [key, typeof value === "string" ? value.trim() : ""];
  })) as ContractorFields;
  if (!values.name) return { values, error: "Укажите ФИО исполнителя." };
  for (const key of keys) {
    const field = contractorFields[key];
    if (values[key].includes("\0") || values[key].length > field.limit) {
      return { values, error: `${field.label} · допустимо до ${field.limit} символов.` };
    }
  }
  if (values.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) return { values, error: "Проверьте адрес электронной почты." };
  try {
    if (!(await saveContractor(id, values, version))) return { values, error: conflict };
  } catch (error) {
    console.error("[admin] failed to save contractor:", describeDbError(error));
    return { values, error: "Не удалось сохранить карточку. Повторите попытку." };
  }
  revalidatePath(path);
  if (version !== null) return { revision: String(version + 1) };
  redirect(`${path}?card=${id}`);
}

export async function archiveContractorAction(
  id: string, version: number, archived: boolean,
): Promise<ContractorActionState> {
  if (!(await isOwner())) return { error: sessionExpired };
  if (!isUuid(id) || !Number.isSafeInteger(version) || version < 1 || typeof archived !== "boolean") return { error: "Карточка недоступна." };
  try {
    if (!(await archiveContractor(id, version, archived))) return { error: conflict };
  } catch (error) {
    console.error("[admin] failed to update contractor status:", describeDbError(error));
    return { error: "Не удалось изменить статус карточки. Повторите попытку." };
  }
  revalidatePath(path);
  redirect(`${path}?card=${id}${archived ? "&status=archive" : ""}`);
}
