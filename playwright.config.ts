import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { defineConfig } from "@playwright/test";

/**
 * Сквозные тесты панели заявок и формы. Требуют собранного проекта (npm run build)
 * и тестовой базы PostgreSQL в TEST_DATABASE_URL — все данные в ней удаляются.
 *
 * Поднимаются два сервера: рабочий (порт 3201) и с недоступной базой (порт 3202)
 * для проверки, что ошибка базы не приводит к сообщению об успешной отправке,
 * и имитации MAX Bot API (порт 3203) и Telegram Bot API (порт 3204) для проверки чат-ботов.
 */
export const E2E_ADMIN_LOGIN = "pyatakovvv@gmail.com";
export const E2E_MANAGER_LOGIN = "pog_07@mail.ru";
export const E2E_MANAGER_PASSWORD = "TestMgr9Q4";
export const E2E_ADMIN_PASSWORD = "e2e-admin-password-123";
export const E2E_MAX_TOKEN = "e2e-max-token";
export const E2E_MAX_SECRET = "e2e-max-webhook-secret-0123456789abcdef";
export const E2E_MAX_MOCK = "http://127.0.0.1:3203";
export const E2E_TG_TOKEN = "123456789:AAE_e2e-telegram-token-0123456789";
export const E2E_TG_SECRET = "e2e-telegram-webhook-secret-0123456789abcdef";
export const E2E_TG_MOCK = "http://127.0.0.1:3204";

if (!process.env.E2E_MAIL_DIRECTORY) {
  const directory = mkdtempSync(join(tmpdir(), "integro-e2e-mail-"));
  execFileSync("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=localhost",
    "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1",
    "-keyout", join(directory,"key.pem"), "-out", join(directory,"cert.pem"),
  ], { stdio:"ignore" });
  process.env.E2E_MAIL_DIRECTORY = directory;
}
const preload = resolve("tests/e2e/integrations-preload.cjs");

const common = {
  ADMIN_PASSWORD: E2E_ADMIN_PASSWORD,
  ADMIN_MANAGER_PASSWORD: E2E_MANAGER_PASSWORD,
  SMTP_HOST: "127.0.0.1",
  SMTP_PORT: "3205",
  SMTP_SECURE: "true",
  NODE_EXTRA_CA_CERTS: join(process.env.E2E_MAIL_DIRECTORY,"cert.pem"),
  SMTP_USER: "e2e@example.test",
  SMTP_PASSWORD: "e2e-smtp-password",
  SMARTCAPTCHA_SITE_KEY: "e2e-captcha-public",
  SMARTCAPTCHA_SERVER_KEY: "e2e-captcha-secret",
  NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require=${JSON.stringify(preload)}`.trim(),
  MAIL_TO: "",
  NODE_ENV: "production",
  SITE_URL: "https://intsoftholding.ru",
};

export default defineConfig({
  testDir: "tests/e2e",
  workers: 1,
  timeout: 60_000,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:3201", locale: "ru-RU" },
  webServer: [
    {
      command: "node tests/e2e/smtp-mock-server.mjs",
      url: "http://127.0.0.1:3206",
      env: { E2E_MAIL_DIRECTORY: process.env.E2E_MAIL_DIRECTORY },
      reuseExistingServer: false,
    },
    {
      command: "node tests/e2e/max-mock-server.mjs 3203",
      url: `${E2E_MAX_MOCK}/__health`,
      env: { MAX_MOCK_TOKEN: E2E_MAX_TOKEN },
      reuseExistingServer: false,
    },
    {
      command: "node tests/e2e/telegram-mock-server.mjs 3204",
      url: `${E2E_TG_MOCK}/__health`,
      env: { TG_MOCK_TOKEN: E2E_TG_TOKEN },
      reuseExistingServer: false,
    },
    {
      command: "npx next start -p 3201",
      url: "http://localhost:3201/kontakty",
      env: {
        ...common,
        DATABASE_URL: process.env.TEST_DATABASE_URL ?? "",
        // Чат-бот MAX с имитацией API (tests/e2e/max-mock-server.mjs).
        MAX_BOT_TOKEN: E2E_MAX_TOKEN,
        MAX_WEBHOOK_SECRET: E2E_MAX_SECRET,
        MAX_API_BASE_URL: E2E_MAX_MOCK,
        // Telegram-бот с имитацией Bot API (tests/e2e/telegram-mock-server.mjs).
        TELEGRAM_BOT_TOKEN: E2E_TG_TOKEN,
        TELEGRAM_WEBHOOK_SECRET: E2E_TG_SECRET,
        TELEGRAM_BOT_USERNAME: "integro_test_bot",
        TELEGRAM_API_BASE_URL: E2E_TG_MOCK,
      },
      reuseExistingServer: false,
    },
    {
      command: "npx next start -p 3202",
      url: "http://localhost:3202/kontakty",
      env: { ...common, DATABASE_URL: "postgresql://nobody:nothing@127.0.0.1:9/none" },
      reuseExistingServer: false,
    },
  ],
});
