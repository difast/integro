import { expect, test, type Page } from "@playwright/test";
import { E2E_ADMIN_LOGIN, E2E_ADMIN_PASSWORD } from "../../playwright.config";
import { requestAdminCode } from "./integrations";

test.skip(!process.env.TEST_DATABASE_URL, "TEST_DATABASE_URL is not set");

async function begin(page: Page) {
  await page.goto("/admin/vhod");
  await page.getByLabel("Логин").fill(E2E_ADMIN_LOGIN);
  await page.getByLabel("Пароль").fill(E2E_ADMIN_PASSWORD);
  return requestAdminCode(page);
}

async function verify(page: Page, code: string) {
  await page.getByLabel("Код из письма").fill(code);
  await page.getByRole("button", { name:"Подтвердить вход" }).click();
  await page.waitForURL(/\/admin$/);
}

test("почтовый код, вход после перезапуска и завершение другой сессии", async ({ browser, baseURL }) => {
  const first = await browser.newContext({ baseURL });
  const second = await browser.newContext({ baseURL });
  const one = await first.newPage();
  const two = await second.newPage();
  let restored: Awaited<ReturnType<typeof browser.newContext>> | undefined;
  try {
    const code = await begin(one);
    expect((await first.cookies()).some(cookie => cookie.name === "__Host-integro-admin")).toBe(false);
    await one.getByLabel("Код из письма").fill(code === "000000" ? "000001" : "000000");
    await one.getByRole("button", { name:"Подтвердить вход" }).click();
    await expect(one.getByText(/Код неверный/)).toBeVisible();
    await verify(one, code);
    const session = (await first.cookies()).find(cookie => cookie.name === "__Host-integro-admin");
    expect(session?.httpOnly).toBe(true);
    expect(session?.expires).toBeGreaterThan(Date.now()/1000 + 30 * 86400);
    restored = await browser.newContext({ baseURL, storageState:await first.storageState() });
    const reopened = await restored.newPage();
    await reopened.goto("/admin/ustroystva");
    await expect(reopened.getByText("Это устройство")).toBeVisible();
    await verify(two, await begin(two));
    await reopened.reload();
    await reopened.getByRole("button", { name:"Завершить сессию" }).first().click();
    await expect(reopened.getByRole("button", { name:"Завершить сессию" })).toHaveCount(0);
    await two.goto("/admin");
    await expect(two).toHaveURL(/\/admin\/vhod$/);
    await expect(reopened.getByText("Это устройство")).toBeVisible();
  } finally {
    await restored?.close();
    await first.close();
    await second.close();
  }
});
