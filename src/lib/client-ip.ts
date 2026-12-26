import "server-only";
import { isIP } from "node:net";
import { headers } from "next/headers";

/**
 * Адрес клиента за прокси хостинга. X-Real-IP выставляет прокси, поэтому он
 * в приоритете; X-Forwarded-For может содержать значения, переданные клиентом.
 */
export async function getClientIp(): Promise<string> {
  const h = await headers();
  return (
    h.get("x-real-ip")?.trim() ||
    h.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

// Предполагается, что Timeweb перезаписывает X-Real-IP на входе и закрывает прямой доступ к приложению.
export async function getPublicClientIp(): Promise<string | null> {
  if (process.env.TRUST_TIMEWEB_REAL_IP !== "true") return null;
  const value = (await headers()).get("x-real-ip")?.trim() ?? "";
  if (value.includes("%")) return null;
  const version = isIP(value);
  if (version === 6) return new URL(`http://[${value}]`).hostname;
  return version === 4 ? value : null;
}
