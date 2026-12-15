import "server-only";
import { randomUUID } from "node:crypto";
import { query } from "@/lib/db";

const keyPrefix = "document_link:";
const diskHosts = new Set(["disk.yandex.ru", "disk.yandex.com", "disk.360.yandex.ru"]);
const defaults = [
  { id: "inspection-act", title: "Акт осмотра", url: null },
  { id: "letterhead", title: "Фирменный бланк", url: null },
];

export type DocumentLink = { id: string; title: string; url: string | null };

export function parseDiskUrl(value: unknown): URL | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || !diskHosts.has(url.hostname) || url.port || url.username || url.password) return null;
    return url.pathname === "/" ? null : url;
  } catch {
    return null;
  }
}

function fromRow(row: { key: string; value: unknown }): DocumentLink | null {
  if (!row.value || typeof row.value !== "object") return null;
  const value = row.value as { title?: unknown; url?: unknown };
  const url = parseDiskUrl(value.url);
  if (typeof value.title !== "string" || !url) return null;
  return { id: row.key.slice(keyPrefix.length), title: value.title, url: url.href };
}

export async function listDocumentLinks(): Promise<DocumentLink[]> {
  const rows = await query<{ key: string; value: unknown }>(
    "SELECT key, value FROM app_settings WHERE starts_with(key, $1) ORDER BY value->>'title', key",
    [keyPrefix],
  );
  const links = new Map<string, DocumentLink>(defaults.map((document) => [document.id, document]));
  for (const row of rows) {
    const document = fromRow(row);
    if (document) links.set(document.id, document);
  }
  return [...links.values()];
}

export async function getDocumentLink(id: string): Promise<DocumentLink | null> {
  const [row] = await query<{ key: string; value: unknown }>(
    "SELECT key, value FROM app_settings WHERE key = $1", [`${keyPrefix}${id}`],
  );
  return row ? fromRow(row) : null;
}

export async function saveDocumentLink(id: string, title: string, url: URL): Promise<boolean> {
  const value = JSON.stringify({ title, url: url.href });
  const isDefault = defaults.some((document) => document.id === id);
  if (id && !isDefault) {
    const rows = await query(
      "UPDATE app_settings SET value = $2, updated_at = now() WHERE key = $1 RETURNING key",
      [`${keyPrefix}${id}`, value],
    );
    return rows.length > 0;
  }
  await query(
    `INSERT INTO app_settings (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [`${keyPrefix}${id || randomUUID()}`, value],
  );
  return true;
}
