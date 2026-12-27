import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";

export const ADMIN_PASSWORD_MIN_LENGTH = 12;
export const ADMIN_MANAGER_PASSWORD_MIN_LENGTH = 10;

const accounts = [
  {
    id: "primary",
    login: "pyatakovvv@gmail.com",
    passwordVariable: "ADMIN_PASSWORD",
    minLength: ADMIN_PASSWORD_MIN_LENGTH,
  },
  {
    id: "manager",
    login: "pog_07@mail.ru",
    passwordVariable: "ADMIN_MANAGER_PASSWORD",
    minLength: ADMIN_MANAGER_PASSWORD_MIN_LENGTH,
  },
] as const;

type AdminAccount = (typeof accounts)[number];
export type AdminAccountId = AdminAccount["id"];
export type AdminPasswordStatus = "ok" | "missing" | "too_short";

function passwordStatus(value: string | undefined, minLength: number): AdminPasswordStatus {
  if (!value?.trim()) return "missing";
  return value.length >= minLength ? "ok" : "too_short";
}

export function adminPasswordStatus(value = process.env.ADMIN_PASSWORD): AdminPasswordStatus {
  return passwordStatus(value, ADMIN_PASSWORD_MIN_LENGTH);
}

function configuredPassword(account: AdminAccount): string | null {
  const value = process.env[account.passwordVariable];
  return value !== undefined && passwordStatus(value, account.minLength) === "ok" ? value : null;
}

export function adminEmailFor(id: AdminAccountId): string {
  return accounts.find(candidate => candidate.id === id)!.login;
}

export function adminAccountForLogin(login: string): AdminAccountId | "unknown" {
  return accounts.find(candidate => candidate.login === login.trim().toLowerCase())?.id ?? "unknown";
}

export function adminAccountEnabled(id: AdminAccountId): boolean {
  const account = accounts.find((candidate) => candidate.id === id);
  return Boolean(account && configuredPassword(account));
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

export function verifyAdminCredentials(login: string, password: string): AdminAccountId | null {
  const account = accounts.find((candidate) => candidate.login === login.trim().toLowerCase());
  const expected = account ? configuredPassword(account) : null;
  // Делаем сравнение хешей и для неизвестного логина, и для отключённого аккаунта.
  const matches = timingSafeEqual(digest(password), digest(expected ?? "unconfigured-integro-account"));
  return account && expected && matches ? account.id : null;
}
