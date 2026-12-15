"use server";

import { revalidatePath } from "next/cache";
import { isAdmin } from "@/lib/admin/auth";
import { parseDiskUrl, saveDocumentLink } from "@/lib/admin/document-links";
import { describeDbError } from "@/lib/db";
import type { ActionState } from "../actions";

export async function saveDocumentAction(id: string, _state: ActionState, formData: FormData): Promise<ActionState> {
  if (!(await isAdmin())) return { status: "error", message: "Сессия истекла. Войдите снова." };

  const name = formData.get("title");
  const title = typeof name === "string" ? name.trim() : "";
  if (!title || title.length > 120) return { status: "error", message: "Укажите название до 120 символов." };
  const url = parseDiskUrl(formData.get("url"));
  if (!url) return { status: "error", message: "Укажите HTTPS-ссылку на файл Яндекс Диска." };

  try {
    if (!(await saveDocumentLink(id, title, url))) return { status: "error", message: "Документ не найден." };
    revalidatePath("/admin/dokumenty");
    return { status: "success", message: id ? "Изменения сохранены." : "Документ добавлен." };
  } catch (error) {
    console.error("[admin] save document link failed:", describeDbError(error));
    return { status: "error", message: "Не удалось сохранить документ. Попробуйте ещё раз." };
  }
}
