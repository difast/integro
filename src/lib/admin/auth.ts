import "server-only";
import { isMailConfigured } from "@/lib/mail";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { describeDbError, isDatabaseConfigured } from "@/lib/db";
import { adminAccountEnabled, adminPasswordStatus, type AdminAccountId } from "./password";
import { deleteSession, getSessionAccount, touchPersistentSession } from "./session-store";

/**
 * Сессия администратора: случайный токен в cookie (HttpOnly, SameSite=Lax,
 * Secure в production), в базе — только его хеш. Подтверждённая сессия не имеет срока на сервере.
 *
 * SameSite=Lax: cookie не отправляется с межсайтовыми POST-запросами, а Server
 * Actions дополнительно сверяют заголовки Origin и Host (защита от CSRF).
 * Lax, а не Strict, — чтобы ссылка на заявку из письма открывалась без повторного входа.
 */

const isProduction = process.env.NODE_ENV === "production";
// Префикс __Host- запрещает установку cookie с поддоменов и без Secure.
export const SESSION_COOKIE = isProduction ? "__Host-integro-admin" : "integro-admin";

export type AdminSetupProblem = "password_missing" | "password_too_short" | "database_missing" | "smtp_missing";

/** Что мешает включить вход. Пустой список — вход доступен. */
export function adminSetupProblems(): AdminSetupProblem[] {
  const problems: AdminSetupProblem[] = [];
  const password = adminPasswordStatus();
  if (password !== "ok" && !adminAccountEnabled("manager")) {
    problems.push(password === "missing" ? "password_missing" : "password_too_short");
  }
  if (!isDatabaseConfigured()) problems.push("database_missing");
  if (!isMailConfigured()) problems.push("smtp_missing");
  return problems;
}

const persistentCookieAge = 400 * 24 * 60 * 60;
const cookieSettings = { httpOnly:true, secure:isProduction, sameSite:"lax" as const, path:"/" };
export const LOGIN_CODE_COOKIE = isProduction ? "__Host-integro-admin-code" : "integro-admin-code";

export async function setAdminSessionCookie(token: string): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, token, { ...cookieSettings, maxAge:persistentCookieAge });
}

export async function setLoginCodeCookie(token: string, maxAge: number): Promise<void> {
  (await cookies()).set(LOGIN_CODE_COOKIE, token, { ...cookieSettings, maxAge });
}

export async function currentLoginChallenge(): Promise<string | null> {
  return (await cookies()).get(LOGIN_CODE_COOKIE)?.value ?? null;
}

export async function currentAdminSession(): Promise<string | null> {
  return (await cookies()).get(SESSION_COOKIE)?.value ?? null;
}

export async function renewAdminDevice(): Promise<boolean> {
  const token = await currentAdminSession();
  if (!token || !(await getAdminAccount())) return false;
  if (await touchPersistentSession(token)) await setAdminSessionCookie(token);
  return true;
}

export async function endSession(): Promise<void> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) await deleteSession(token).catch(() => {});
  store.delete({ name: SESSION_COOKIE, path: "/", secure: isProduction, httpOnly: true, sameSite: "lax" });
}

export async function getAdminAccount(): Promise<AdminAccountId | null> {
  if (!isDatabaseConfigured()) return null;
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  try {
    const account = await getSessionAccount(token);
    return account && adminAccountEnabled(account) ? account : null;
  } catch (error) {
    console.error("[admin] session check failed:", describeDbError(error));
    return null;
  }
}

export async function isAdmin(): Promise<boolean> {
  return (await getAdminAccount()) !== null;
}

/** Для страниц админки: без сессии — на страницу входа. */
export async function requireAdminPage(): Promise<AdminAccountId> {
  const account = await getAdminAccount();
  if (!account) redirect("/admin/vhod");
  return account;
}

export async function requireOwnerPage(): Promise<"primary"> {
  const account = await requireAdminPage();
  if (account !== "primary") redirect("/admin");
  return account;
}

export async function isOwner(): Promise<boolean> {
  return (await getAdminAccount()) === "primary";
}

export class UnauthorizedError extends Error {
  constructor() {
    super("Unauthorized");
    this.name = "UnauthorizedError";
  }
}

/** Для серверных действий и API: без сессии — исключение. */
export async function requireAdmin(): Promise<void> {
  if (!(await isAdmin())) throw new UnauthorizedError();
}
