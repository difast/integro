import { completeAdminLogin, mockCaptchaWidget } from "./integrations";
import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { E2E_ADMIN_LOGIN, E2E_ADMIN_PASSWORD } from "../../playwright.config";

const databaseUrl = process.env.TEST_DATABASE_URL;
test.skip(!databaseUrl, "TEST_DATABASE_URL is not set");

test.beforeEach(async ({ context }) => {
  await mockCaptchaWidget(context);
  await context.addInitScript(() => localStorage.setItem("integro-cookie-notice", "accepted-v1"));
});

test("контакты: телефон обязателен, описание можно пропустить, загрузка файлов удалена", async ({ page }) => {
  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  const name = `Тест формы ${Date.now()}`;
  try {
    await page.goto("/kontakty");
    const main = page.getByRole("main");
    await expect(main.locator('input[type="file"]')).toHaveCount(0);
    await expect(main.getByLabel("Опишите задачу")).not.toHaveAttribute("required", "");
    const form = main.locator("form").filter({ has: page.getByRole("button", { name: "Отправить заявку", exact: true }) });
    const phone = form.getByLabel("Телефон");
    await expect(phone).toHaveAttribute("required", "");
    await form.getByLabel("Как к вам обращаться").fill(name);
    await form.getByLabel("Электронная почта").fill("contact@example.test");
    await form.locator('input[name="consent"]').check();
    await form.getByRole("button", { name: "Отправить заявку", exact: true }).click();
    await expect(form.getByText("Укажите номер телефона")).toBeVisible();
    await expect(phone).toBeFocused();
    expect((await db.query("SELECT id FROM requests WHERE name=$1", [name])).rows).toHaveLength(0);

    await phone.fill("+7 900 555-12-34");
    await page.waitForTimeout(3_100);
    await form.getByRole("button", { name: "Отправить заявку", exact: true }).click();
    await expect(form.getByText(/Заявка отправлена/)).toBeVisible();
    const result = await db.query("SELECT id, phone, message FROM requests WHERE name=$1", [name]);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ phone: "+7 900 555-12-34", message: "" });
    const schema = await db.query("SELECT to_regclass('public.request_files') AS table");
    expect(schema.rows[0]?.table).toBeNull();

    await page.goto("/admin/vhod");
    await page.getByLabel("Логин").fill(E2E_ADMIN_LOGIN);
    await page.getByLabel("Пароль").fill(E2E_ADMIN_PASSWORD);
    await completeAdminLogin(page);
    await page.waitForURL(/\/admin$/);
    await page.goto(`/admin/zayavki/${result.rows[0].id}`);
    await expect(page.getByText("Описание не указано.")).toBeVisible();
    await expect(page.getByText(/Файлы клиента/)).toHaveCount(0);
  } finally {
    await db.query("DELETE FROM requests WHERE name=$1", [name]);
    await db.end();
  }
});

test("всплывающая заявка отправляется с телефоном и без описания", async ({ page }) => {
  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  const name = `Тест окна ${Date.now()}`;
  try {
    await page.goto("/uslugi/sudebnaya-ekspertiza");
    await page.getByRole("main").getByRole("link", { name: "Оставить заявку" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Оставить заявку" });
    await expect(dialog.locator('input[type="file"]')).toHaveCount(0);
    await expect(dialog.locator('input[name="mailingConsent"]')).not.toBeChecked();
    await dialog.getByLabel("Как к вам обращаться").fill(name);
    await dialog.getByLabel("Телефон").fill("+7 900 555-12-35");
    await dialog.locator('input[name="consent"]').check();
    await page.waitForTimeout(3_100);
    await dialog.getByRole("button", { name: "Отправить заявку" }).click();
    await expect(page.getByRole("heading", { name: "Заявка отправлена" })).toBeVisible();
    const result = await db.query("SELECT phone, message FROM requests WHERE name=$1", [name]);
    expect(result.rows).toEqual([{ phone: "+7 900 555-12-35", message: "" }]);
  } finally {
    await db.query("DELETE FROM requests WHERE name=$1", [name]);
    await db.end();
  }
});

test("карточка заявки показывает поисковый источник и маршрут от входа до отправки", async ({ page }) => {
  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  const name = `Тест маршрута ${Date.now()}`;
  try {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/uslugi", { referer: "https://www.yandex.ru/search/?text=private-query" });
    await page.getByRole("link", { name: "Подробнее: Судебная экспертиза" }).click();
    await page.waitForURL("/uslugi/sudebnaya-ekspertiza");
    await page.getByRole("navigation", { name: "Основная навигация" }).getByRole("link", { name: "Контакты", exact: true }).click();
    await page.waitForURL("/kontakty");

    const main = page.getByRole("main");
    await main.getByLabel("Как к вам обращаться").fill(name);
    await main.getByLabel("Телефон").fill("+7 900 555-52-36");
    await main.locator('input[name="consent"]').check();
    await page.waitForTimeout(3_100);
    await main.getByRole("button", { name: "Отправить заявку", exact: true }).click();
    await expect(main.getByText(/Заявка отправлена/)).toBeVisible();
    const { rows } = await db.query("SELECT id, attribution FROM requests WHERE name=$1", [name]);
    expect(rows).toHaveLength(1);
    expect(rows[0].attribution).toMatchObject({ landing: "/uslugi", referrer: "www.yandex.ru", pageViews: 3 });
    expect(rows[0].attribution.journey.map(({ path }: { path: string }) => path)).toEqual([
      "/uslugi", "/uslugi/sudebnaya-ekspertiza", "/kontakty",
    ]);
    expect(JSON.stringify(rows[0].attribution)).not.toContain("private-query");

    await page.goto("/admin/vhod");
    await page.getByLabel("Логин").fill(E2E_ADMIN_LOGIN);
    await page.getByLabel("Пароль").fill(E2E_ADMIN_PASSWORD);
    await completeAdminLogin(page);
    await page.waitForURL(/\/admin$/);
    await page.goto(`/admin/zayavki/${rows[0].id}`);
    const visit = page.getByRole("region", { name: "Переходы на сайте" });
    await expect(visit.getByText("Переход из поиска · Яндекс")).toBeVisible();
    await expect(visit.getByRole("list", { name: "Страницы по порядку" }).getByRole("listitem")).toHaveCount(3);
    await expect(visit.getByText(/До отправки с первого записанного просмотра/)).toBeVisible();
  } finally {
    await db.query("DELETE FROM requests WHERE name=$1", [name]);
    await db.end();
  }
});

test("заявка с одним телефоном в описании сохраняется на проверку без уведомления", async ({ page }) => {
  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  const name = `Проверка антиспама ${Date.now()}`;
  try {
    await page.goto("/kontakty");
    const main = page.getByRole("main");
    await main.getByLabel("Как к вам обращаться").fill(name);
    await main.getByLabel("Телефон").fill("+7 900 555-52-39");
    await main.getByLabel("Опишите задачу").fill("+79005555239");
    await main.locator('input[name="consent"]').check();
    await page.waitForTimeout(3_100);
    await main.getByRole("button", { name: "Отправить заявку", exact: true }).click();
    await expect(main.getByText(/Заявка отправлена/)).toBeVisible();
    const { rows: [stored] } = await db.query("SELECT id, review_reasons FROM requests WHERE name=$1", [name]);
    expect(stored.review_reasons).toEqual(expect.arrayContaining(["fast_fill","contact_only"]));
    expect((await db.query("SELECT id FROM notifications WHERE dedupe_key=$1", [`request:${stored.id}`])).rowCount).toBe(0);
    await page.goto("/admin/vhod");
    await page.getByLabel("Логин").fill(E2E_ADMIN_LOGIN);
    await page.getByLabel("Пароль").fill(E2E_ADMIN_PASSWORD);
    await completeAdminLogin(page);
    await page.waitForURL(/\/admin$/);
    await page.getByRole("link", { name: "На проверке", exact: true }).click();
    await expect(page).toHaveURL(/review=1/);
    await page.getByRole("link", { name: new RegExp(name) }).first().click();
    await expect(page.getByText("В описании только контактные данные")).toBeVisible();
    await page.getByRole("button", { name: "Отметить проверенной" }).click();
    await expect(page.getByRole("heading", { name: "Заявка проверена" })).toBeVisible();
  } finally {
    await db.query("DELETE FROM requests WHERE name=$1", [name]);
    await db.end();
  }
});
