import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { E2E_ADMIN_LOGIN, E2E_ADMIN_PASSWORD } from "../../playwright.config";
import { completeAdminLogin, mockCaptchaWidget } from "./integrations";

const databaseUrl = process.env.TEST_DATABASE_URL;
test.skip(!databaseUrl, "TEST_DATABASE_URL is not set");

test("обратный звонок на выбранных страницах сохраняет телефон, направление и страницу услуги в CRM", async ({ page, context }) => {
  await mockCaptchaWidget(context);
  await context.addInitScript(() => localStorage.setItem("integro-cookie-notice", "accepted-v1"));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Заказать звонок" })).toBeVisible();
  await page.goto("/uslugi/tovarovedcheskaya-ekspertiza");
  await expect(page.getByRole("heading", { name: "Заказать звонок" })).toHaveCount(0);

  page = await context.newPage();
  await page.setViewportSize({ width: 390, height: 844 });

  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  const number = "+7 900 563-21-87";
  const path = "/uslugi/proverka-smet";
  try {
    await page.goto(path + "?utm_source=callback-e2e");
    const form = page.getByRole("form", { name: "Заказать звонок" });
    await expect(form.getByRole("textbox", { name: "Телефон", exact: true })).toBeVisible();
    await expect(form.locator('input[name="name"], input[name="email"]')).toHaveCount(0);
    const button = form.getByRole("button", { name: "Перезвоните мне" });
    await button.click();
    await expect(form.getByText("Укажите номер телефона")).toBeVisible();
    await form.getByLabel("Телефон").fill(number);
    await button.click();
    await expect(form.getByText("Необходимо согласие на обработку персональных данных")).toBeVisible();
    await form.getByRole("checkbox").check();
    await page.waitForTimeout(20_100);
    await button.click();
    await expect(form.getByText("Запрос принят. Мы перезвоним по указанному номеру.")).toBeVisible();

    const { rows } = await db.query(`
      SELECT id,name,phone,email,service,source_page,context,message,review_reasons,attribution->>'utm_source' AS utm
      FROM requests WHERE phone=$1`, [number]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      name: "Обратный звонок", phone: number, email: "", message: "", service: "ekspertnye-issledovaniya",
      source_page: path + "?utm_source=callback-e2e", utm: "callback-e2e",
      context: "Обратный звонок; Страница услуги: Проверка сметной документации", review_reasons: [],
    });
    const { id } = rows[0];
    const notices = await db.query("SELECT title FROM notifications WHERE dedupe_key=$1", [`request:${id}`]);
    expect(notices.rows).toEqual([{ title: "Новая заявка с сайта: обратный звонок" }]);

    await page.goto("/admin/vhod");
    await page.getByLabel("Логин").fill(E2E_ADMIN_LOGIN);
    await page.getByLabel("Пароль").fill(E2E_ADMIN_PASSWORD);
    await completeAdminLogin(page);
    await page.goto(`/admin/zayavki/${id}`);
    await expect(page.getByRole("heading", { name: "Обратный звонок", exact: true })).toBeVisible();
    await expect(page.getByText(path, { exact: false }).first()).toBeVisible();
  } finally {
    await db.query("DELETE FROM requests WHERE phone=$1", [number]);
    await db.end();
  }
});
