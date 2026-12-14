import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { PoolClient } from "pg";
import type { AdminAccountId } from "@/lib/admin/password";
import { query } from "@/lib/db";
import { maxApi } from "@/lib/max/api";
import { telegramApi } from "@/lib/telegram/api";
import { getTelegramConfig } from "@/lib/telegram/config";

export type Messenger = "telegram" | "max";
export const ADMIN_LINK_PREFIX = "admin_";
const TTL_MINUTES = 15;
const hash = (code: string) => createHash("sha256").update(code).digest("hex");

async function issueCode(transport: Messenger, account: AdminAccountId) {
  const code = randomBytes(16).toString("hex");
  await query("DELETE FROM admin_link_codes WHERE expires_at < now() OR used_at IS NOT NULL");
  await query(
    "INSERT INTO admin_link_codes (code_hash, expires_at, transport, account) VALUES ($1, now() + make_interval(mins => $2), $3, $4)",
    [hash(code), TTL_MINUTES, transport, account],
  );
  return ADMIN_LINK_PREFIX + code;
}

export async function createTelegramLink(account: AdminAccountId = "primary") {
  const username = getTelegramConfig().username ?? (await telegramApi.getMe()).username;
  if (!username || !/^[a-zA-Z0-9_]+$/.test(username)) throw new Error("Не удалось определить имя бота в Telegram.");
  const code = await issueCode("telegram", account);
  return { url: `https://t.me/${username}?start=${code}`, expiresInMinutes: TTL_MINUTES };
}

export async function createMaxLink(account: AdminAccountId) {
  const username = (await maxApi.getMe()).username;
  if (!username || !/^[a-zA-Z0-9_.-]+$/.test(username)) throw new Error("Не удалось определить имя бота в MAX.");
  const code = await issueCode("max", account);
  return { url: `https://max.ru/${username}?start=${code}`, code, expiresInMinutes: TTL_MINUTES };
}

/** Код и привязка фиксируются в той же транзакции, что и событие бота. */
export async function consumeMessengerLink(
  db: Pick<PoolClient, "query">, transport: Messenger, code: string, targetId: number, displayName: string,
): Promise<boolean> {
  if (!/^[a-f0-9]{32}$/.test(code) || !Number.isSafeInteger(targetId) || targetId <= 0) return false;
  const { rows } = await db.query<{ account: AdminAccountId }>(
    `UPDATE admin_link_codes SET used_at = now()
     WHERE code_hash = $1 AND transport = $2 AND used_at IS NULL AND expires_at > now() RETURNING account`,
    [hash(code), transport],
  );
  if (!rows[0]) return false;
  const result = await db.query(
    `INSERT INTO notification_recipients (transport, chat_id, display_name, account) VALUES ($1, $2, $3, $4)
     ON CONFLICT (transport, chat_id) DO UPDATE SET active = true, display_name = EXCLUDED.display_name, account = EXCLUDED.account
     WHERE notification_recipients.account IS NULL OR notification_recipients.account = EXCLUDED.account`,
    [transport, targetId, displayName.slice(0, 200), rows[0].account],
  );
  return Boolean(result.rowCount);
}

export type Recipient = { id: string; chatId: string; displayName: string; active: boolean; createdAt: Date; transport: Messenger; account: AdminAccountId | null };

export async function listRecipients(): Promise<Recipient[]> {
  const rows = await query<{ id: string; chat_id: string; display_name: string; active: boolean; created_at: Date; transport: Messenger; account: AdminAccountId | null }>(
    "SELECT id, chat_id, display_name, active, created_at, transport, account FROM notification_recipients ORDER BY id",
  );
  return rows.map((r) => ({ id: String(r.id), chatId: String(r.chat_id), displayName: r.display_name, active: r.active, createdAt: r.created_at, transport: r.transport, account: r.account }));
}

export async function removeRecipient(id: string, account: AdminAccountId): Promise<boolean> {
  if (!/^\d{1,18}$/.test(id)) return false;
  const rows = await query<{ id: string }>(
    "DELETE FROM notification_recipients WHERE id = $1 AND (account = $2 OR account IS NULL) RETURNING id", [id, account],
  );
  return rows.length > 0;
}
