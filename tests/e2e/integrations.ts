import { Client } from "pg";
import { createHash, createHmac } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { expect, type BrowserContext, type Page } from "@playwright/test";

export async function requestAdminCode(page: Page): Promise<string> {
  const login = await page.getByLabel("Логин").inputValue();
  const url = process.env.TEST_DATABASE_URL;
  if (!url || !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) {
    throw new Error("The test mailbox requires an isolated local PostgreSQL database");
  }
  const db = new Client({ connectionString:url });
  await db.connect();
  try {
    for (const account of ["primary","manager"]) {
      const scope = createHmac("sha256", "e2e-captcha-secret").update(`admin:email:send:${account}`).digest("hex");
      await db.query("DELETE FROM public_rate_limits WHERE key=$1", [scope]);
    }
  } finally {
    await db.end();
  }
  const file = join(process.env.E2E_MAIL_DIRECTORY!, createHash("sha256").update(login.trim().toLowerCase()).digest("hex"));
  await rm(file, { force:true });
  await page.getByRole("button", { name:"Войти", exact:true }).click();
  await expect(page).toHaveURL(/\/admin\/vhod\?step=code$/);
  await expect.poll(() => readFile(file,"utf8").catch(() => "")).toMatch(/^\d{6}$/);
  return readFile(file, "utf8");
}

export async function completeAdminLogin(page: Page): Promise<void> {
  await page.getByLabel("Код из письма").fill(await requestAdminCode(page));
  await page.getByRole("button", { name:"Подтвердить вход" }).click();
  await page.waitForURL(/\/admin$/);
}

export async function mockCaptchaWidget(context: BrowserContext): Promise<void> {
  await context.route("https://smartcaptcha.cloud.yandex.ru/captcha.js?render=onload", route => route.fulfill({
    contentType:"application/javascript",
    body:`window.smartCaptcha = {
      render(_node, options) { queueMicrotask(() => options.callback("e2e-captcha-response")); return 0; },
      subscribe() { return () => {}; }, destroy() {}
    };`,
  }));
}
