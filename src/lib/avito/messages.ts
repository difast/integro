import "server-only";
import { createHash } from "node:crypto";
import { chatFiltersToSearch } from "@/lib/chat/filters";
import { withTransaction } from "@/lib/db";
import { notify, throttledKey } from "@/lib/notifications/service";
import { markError, markOk } from "@/lib/ops/monitor";

/** Нормализованное входящее текстовое сообщение. Этот модуль не принимает запросы извне. */
export type AvitoMessage = {
  accountId: string;
  threadId: string;
  messageId: string;
  receivedAt: Date;
  text: string;
  contact?: { id?: string; name?: string };
  listing?: { id?: string; title?: string };
};

export function avitoMessageKey(accountId: string, threadId: string, messageId: string): string {
  return "avito:" + createHash("sha256").update(JSON.stringify([accountId, threadId, messageId])).digest("hex");
}

export async function saveAvitoMessage(message: AvitoMessage): Promise<{ clientId: string; inserted: boolean }> {
  const accountId = message.accountId.trim();
  const threadId = message.threadId.trim();
  const messageId = message.messageId.trim();
  const text = message.text.trim().slice(0, 4000);
  if (!accountId || accountId.length > 100 || !threadId || threadId.length > 200 ||
      !messageId || messageId.length > 200 || !text || !Number.isFinite(message.receivedAt.getTime())) {
    throw new Error("Некорректное сообщение Авито.");
  }
  const key = avitoMessageKey(accountId, threadId, messageId);
  try {
    const result = await withTransaction(async (db) => {
      const { rows: threads } = await db.query<{ id: string }>(
        `INSERT INTO chat_clients (channel, avito_account_id, avito_thread_id, mode, first_seen_at, last_seen_at)
         VALUES ('avito', $1, $2, 'operator', $3, $3)
         ON CONFLICT (avito_account_id, avito_thread_id) WHERE channel = 'avito'
         DO UPDATE SET avito_thread_id = EXCLUDED.avito_thread_id RETURNING id`,
        [accountId, threadId, message.receivedAt],
      );
      const clientId = threads[0]!.id;
      const { rows: saved } = await db.query(
        `INSERT INTO chat_messages (client_id, direction, author, kind, text, external_mid, external_message_id, status, event_time)
         VALUES ($1, 'in', 'client', 'text', $2, $3, $4, 'received', $5)
         ON CONFLICT (external_mid) DO NOTHING RETURNING id`,
        [clientId, text, key, messageId, message.receivedAt],
      );
      if (!saved.length) return { clientId, inserted: false };

      await db.query(
        `UPDATE chat_clients SET
           first_name = coalesce(nullif($3, ''), first_name),
           avito_contact_id = coalesce(nullif($4, ''), avito_contact_id),
           avito_listing_id = coalesce(nullif($5, ''), avito_listing_id),
           avito_listing_title = coalesce(nullif($6, ''), avito_listing_title),
           first_seen_at = least(first_seen_at, $2),
           last_seen_at = greatest(last_seen_at, $2),
           status = CASE WHEN last_message_at IS NULL OR last_message_at <= $2 THEN 'open' ELSE status END,
           needs_reply = CASE WHEN last_message_at IS NULL OR last_message_at <= $2 THEN true ELSE needs_reply END,
           last_message_preview = CASE WHEN last_message_at IS NULL OR last_message_at <= $2 THEN $7 ELSE last_message_preview END,
           last_message_direction = CASE WHEN last_message_at IS NULL OR last_message_at <= $2 THEN 'in' ELSE last_message_direction END,
           last_message_at = greatest(last_message_at, $2),
           updated_at = now()
         WHERE id = $1`,
        [clientId, message.receivedAt, message.contact?.name?.trim().slice(0, 100) ?? "", message.contact?.id?.trim().slice(0, 100) ?? "",
          message.listing?.id?.trim().slice(0, 100) ?? "", message.listing?.title?.trim().slice(0, 200) ?? "", text.replace(/\s+/g, " ").slice(0, 300)],
      );
      await notify({
        type: "message",
        channel: "avito",
        title: "Новое сообщение · Авито",
        link: `/admin/obrashcheniya/${clientId}?${new URLSearchParams({ inbox: chatFiltersToSearch({ channel: "avito" }) })}`,
        dedupeKey: await throttledKey(`message:${clientId}`),
      }, db);
      return { clientId, inserted: true };
    });
    if (result.inserted) await markOk("avito", "process_event");
    return result;
  } catch (error) {
    await markError("avito", "process_event", "Не удалось сохранить сообщение Авито.");
    throw error;
  }
}
