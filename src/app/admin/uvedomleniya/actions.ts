"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { getAdminAccount, requireAdmin } from "@/lib/admin/auth";
import { describeDbError, query } from "@/lib/db";
import { deliverPendingNotifications } from "@/lib/notifications/delivery";
import { markNotificationsRead, notify } from "@/lib/notifications/service";
import { createMaxLink, createTelegramLink, removeRecipient } from "@/lib/notifications/telegram-link";
import { notificationTransports, notificationTypes, saveNotificationSettings, type NotificationType } from "@/lib/ops/settings";
import { ChannelApiError } from "@/lib/chat/errors";
import type { ActionState } from "../actions";

const SESSION_EXPIRED: ActionState = { status: "error", message: "Сессия истекла. Войдите снова." };
const GENERIC_ERROR: ActionState = { status: "error", message: "Не удалось выполнить действие. Попробуйте ещё раз." };

async function authorized(): Promise<boolean> {
  try {
    await requireAdmin();
    return true;
  } catch {
    return false;
  }
}

export async function markRead(_prev: ActionState, formData: FormData): Promise<ActionState> {
  if (!(await authorized())) return SESSION_EXPIRED;
  const id = formData.get("id");
  try {
    const count = id === "all" ? await markNotificationsRead("all") : typeof id === "string" ? await markNotificationsRead([id]) : 0;
    revalidatePath("/admin/uvedomleniya");
    return { status: "success", message: id === "all" ? `Отмечено прочитанными: ${count}.` : "Отмечено прочитанным." };
  } catch (error) {
    console.error("[admin] mark read failed:", describeDbError(error));
    return GENERIC_ERROR;
  }
}

/** Быстрая отметка из колокольчика (без сообщения в интерфейсе). */
export async function markReadQuiet(id: string): Promise<void> {
  if (!(await authorized())) return;
  await markNotificationsRead(id === "all" ? "all" : [id]).catch(() => 0);
}

export async function saveSettings(_prev: ActionState, formData: FormData): Promise<ActionState> {
  if (!(await authorized())) return SESSION_EXPIRED;
  const allowed = notificationTypes.map((t) => t.value) as string[];
  const transports = Object.fromEntries(
    notificationTransports.map((transport) => [
      transport,
      formData.getAll(`${transport}`).filter((v): v is NotificationType => typeof v === "string" && allowed.includes(v)),
    ]),
  ) as Record<(typeof notificationTransports)[number], NotificationType[]>;
  const throttle = Number(formData.get("throttle"));
  if (!Number.isInteger(throttle) || throttle < 1 || throttle > 1440) return { status: "error", message: "Интервал — целое число минут от 1 до 1440." };
  try {
    await saveNotificationSettings({ transports, messageThrottleMinutes: throttle });
  } catch (error) {
    console.error("[admin] notification settings failed:", describeDbError(error));
    return GENERIC_ERROR;
  }
  revalidatePath("/admin/uvedomleniya/nastroyki");
  return { status: "success", message: "Настройки сохранены." };
}

export type LinkState = ActionState & { url?: string; code?: string };

export async function createMessengerLinkAction(transport: "telegram" | "max"): Promise<LinkState> {
  const account = await getAdminAccount();
  if (!account) return SESSION_EXPIRED;
  if (transport !== "telegram" && transport !== "max") return GENERIC_ERROR;
  try {
    const link = transport === "max" ? await createMaxLink(account) : await createTelegramLink(account);
    return { ...link, status: "success", message: `Ссылка действует ${link.expiresInMinutes} минут и только один раз.` };
  } catch (error) {
    const message = error instanceof ChannelApiError ? error.summary : error instanceof Error ? error.message : "ошибка";
    return { status: "error", message: `Не удалось создать ссылку: ${message}` };
  }
}

export async function removeRecipientAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const account = await getAdminAccount();
  if (!account) return SESSION_EXPIRED;
  const id = formData.get("id");
  if (typeof id !== "string" || !(await removeRecipient(id, account).catch(() => false))) return { status: "error", message: "Получатель не найден." };
  revalidatePath("/admin/uvedomleniya/nastroyki");
  return { status: "success", message: "Получатель отключён." };
}

/** Тестовое уведомление доставляется независимо от фильтра типов событий. */
export async function sendTestNotification(): Promise<ActionState> {
  const account = await getAdminAccount();
  if (!account) return SESSION_EXPIRED;
  try {
    const id = await notify({ type: "system", channel: "system", title: "Тестовое уведомление", body: "Проверка доставки", link: "/admin/uvedomleniya/nastroyki", dedupeKey: `test:${randomUUID()}` });
    if (!id) return GENERIC_ERROR;
    await query(
      `INSERT INTO notification_deliveries (notification_id, transport, target_id)
       SELECT $1::bigint, 'push', id FROM push_subscriptions
       UNION ALL SELECT $1::bigint, transport, id FROM notification_recipients
         WHERE active AND (account = $2 OR (account IS NULL AND $2 = 'primary'))
       ON CONFLICT DO NOTHING`,
      [id, account],
    );
    const sent = await deliverPendingNotifications();
    revalidatePath("/admin/uvedomleniya");
    return { status: "success", message: `Тестовое уведомление создано; доставлено сейчас: ${sent}. Результат по каналам — в разделе «Система».` };
  } catch (error) {
    console.error("[admin] test notification failed:", describeDbError(error));
    return GENERIC_ERROR;
  }
}
