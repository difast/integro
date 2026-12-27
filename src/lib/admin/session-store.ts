import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { PoolClient } from "pg";
import { query } from "@/lib/db";
import type { AdminAccountId } from "./password";

/**
 * Хранилище сессий администратора и попыток входа в PostgreSQL.
 * В базе хранится только SHA-256 от случайного токена сессии: по утечке таблицы
 * войти нельзя. Токен — 32 случайных байта из криптографического генератора Node.js.
 */

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export async function getSessionAccount(token: string): Promise<AdminAccountId | null> {
  if (!token || token.length > 200) return null;
  const rows = await query<{ account: AdminAccountId | null }>(
    "SELECT account FROM admin_sessions WHERE token_hash = $1 AND (expires_at IS NULL OR expires_at > now())",
    [hashToken(token)],
  );
  return rows[0]?.account ?? null;
}

export async function deleteSession(token: string): Promise<void> {
  await query("DELETE FROM admin_sessions WHERE token_hash = $1", [hashToken(token)]);
}

export async function deleteAccountSessions(account: AdminAccountId): Promise<void> {
  await query("DELETE FROM admin_sessions WHERE account = $1", [account]);
}

export type AdminDevice = {
  id: string; label: string | null; created: Date; lastSeen: Date; current: boolean;
};

export async function createPersistentSession(account: AdminAccountId, device: string, db: Pick<PoolClient, "query">) {
  const token = randomBytes(32).toString("base64url");
  await db.query(
    "INSERT INTO admin_sessions (token_hash,account,expires_at,device_label) VALUES ($1,$2,NULL,$3)",
    [hashToken(token), account, device],
  );
  return { token };
}

export async function listAdminDevices(account: AdminAccountId, current: string): Promise<AdminDevice[]> {
  return query<AdminDevice>(
    `SELECT device_id AS id,device_label AS label,created_at AS created,last_seen_at AS "lastSeen",
     token_hash=$2 AS current FROM admin_sessions
     WHERE account=$1 AND (expires_at IS NULL OR expires_at>now()) ORDER BY current DESC,last_seen_at DESC`,
    [account,hashToken(current)],
  );
}

export async function revokeAdminDevice(account: AdminAccountId, id: string, current: string): Promise<void> {
  await query("DELETE FROM admin_sessions WHERE account=$1 AND device_id=$2 AND token_hash<>$3", [account,id,hashToken(current)]);
}

export async function touchPersistentSession(token: string): Promise<boolean> {
  const result = await query(
    "UPDATE admin_sessions SET last_seen_at=now() WHERE token_hash=$1 AND expires_at IS NULL RETURNING device_id", [hashToken(token)],
  );
  return result.length > 0;
}

export function deviceLabel(agent: string): string {
  const browser = /Edg(?:A|iOS)?\//i.test(agent) ? "Edge" : /OPR\//i.test(agent) ? "Opera" :
    /(?:Chrome|CriOS)\//i.test(agent) ? "Chrome" : /(?:Firefox|FxiOS)\//i.test(agent) ? "Firefox" :
      /Safari\//i.test(agent) ? "Safari" : "Браузер";
  const platform = /(?:iPhone|iPad|iPod)/i.test(agent) ? "iOS" : /Android/i.test(agent) ? "Android" :
    /Windows/i.test(agent) ? "Windows" : /Macintosh/i.test(agent) ? "macOS" : /Linux/i.test(agent) ? "Linux" : "";
  return platform ? `${browser} · ${platform}` : browser;
}
