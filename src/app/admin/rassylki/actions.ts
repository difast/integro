"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/app/admin/actions";
import { getAdminAccount } from "@/lib/admin/auth";
import { isMailConfigured } from "@/lib/mail";
import { mailingAdminPath, mailingContent } from "@/lib/mailing/model";
import { enqueueMailing } from "@/lib/mailing/repository";
import { isUuid } from "@/lib/requests/repository";
import { absoluteUrl } from "@/lib/site";

export async function startMailing(id: string, audience: number, _state: ActionState, data: FormData): Promise<ActionState> {
  const actor = await getAdminAccount();
  if (!actor) return { status: "error", message: "Сессия истекла. Войдите снова." };
  if (!isMailConfigured() || !absoluteUrl("/")) return { status: "error", message: "Отправка почты пока недоступна." };
  const subject = String(data.get("subject") ?? "").trim();
  const body = String(data.get("body") ?? "").trim();
  const content = mailingContent(subject, body);
  if (!content || data.get("confirm") !== "on" || !isUuid(id) || !Number.isSafeInteger(audience) || audience <= 0) {
    return { status: "error", message: "Проверьте тему, текст письма и подтвердите отправку." };
  }

  try {
    if (await enqueueMailing(id, content.subject, content.body, actor, audience) === "changed") {
      return { status: "error", message: "Список получателей изменился. Обновите страницу перед запуском рассылки." };
    }
  } catch {
    return { status: "error", message: "Не удалось запустить рассылку. Попробуйте ещё раз." };
  }
  revalidatePath(mailingAdminPath);
  redirect(`${mailingAdminPath}?view=compose&queued=1`);
}
