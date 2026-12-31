import { completeAdminLogin, mockCaptchaWidget } from "./integrations";
import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { E2E_ADMIN_LOGIN, E2E_ADMIN_PASSWORD } from "../../playwright.config";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
test.skip(!DATABASE_URL, "TEST_DATABASE_URL is not set");

const db = new Client({ connectionString: DATABASE_URL });
// Свой адрес для ограничения частоты отправки заявок, чтобы не расходовать общий лимит других тестов.
test.use({
  extraHTTPHeaders: { "x-real-ip": "198.51.100.88" },
  // Обычный мобильный браузер: тестовый HeadlessChrome справедливо отсеивается как робот.
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Barcelona 330.0",
});

test.beforeAll(async () => {
  await db.connect();
  for (let i = 0; i < 20; i++) {
    const { rows } = await db.query("SELECT to_regclass('public.marketing_links') AS t");
    if (rows[0].t) break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  await db.query("DELETE FROM marketing_link_clicks");
  await db.query(`INSERT INTO marketing_links (slug, title, owner_label, utm_source, utm_medium, utm_campaign) VALUES
    ('threads-vera', 'Threads — Вера (HR)', 'Вера, HR', 'threads', 'social', 'threads'),
    ('threads', 'Threads — владелец', 'Владелец', 'threads', 'social', 'threads') ON CONFLICT (slug) DO NOTHING`);
  await db.query("TRUNCATE admin_sessions, admin_login_attempts");
});

test.afterAll(async () => {
  await db.end();
});

test.beforeEach(async ({ context }) => {
  await mockCaptchaWidget(context);
  await context.addInitScript(() => localStorage.setItem("integro-cookie-notice", "accepted-v1"));
});

const clicks = async (slug: string) =>
  Number(
    (await db.query("SELECT count(*) FROM marketing_link_clicks c JOIN marketing_links l ON l.id = c.link_id WHERE l.slug = $1", [slug])).rows[0]
      .count,
  );

test("короткая ссылка: переход засчитывается, роботы — нет, неизвестная ссылка ведёт на главную", async ({ page, request }) => {
  await page.goto("/go/threads-vera");
  await expect(page).toHaveURL(/\/\?utm_source=threads&utm_medium=social&utm_campaign=threads&utm_content=threads-vera$/);
  expect(await clicks("threads-vera")).toBe(1);

  const preview = await request.get("/go/threads", { headers: { "user-agent": "facebookexternalhit/1.1" }, maxRedirects: 0 });
  expect(preview.status()).toBe(302);
  expect(preview.headers().location).toBe("/?utm_source=threads&utm_medium=social&utm_campaign=threads&utm_content=threads");
  expect(await clicks("threads")).toBe(0);

  const unknown = await request.get("/go/no-such-link", { maxRedirects: 0 });
  expect(unknown.headers().location).toBe("/");
});

test("заявка после перехода по ссылке видна во вкладке «Маркетинг»", async ({ page }) => {
  const name = `Threads ${Date.now()}`;
  await page.goto("/go/threads");
  // Сайт запоминает источник перехода сразу после загрузки страницы; дальше посетитель ходит по сайту.
  await page.waitForFunction(() => sessionStorage.getItem("integro-attribution")?.includes("utm_content"));
  await page.goto("/kontakty");
  await page.getByLabel("Как к вам обращаться").fill(name);
  await page.getByLabel("Телефон").fill("+7 999 765-43-21");
  await page.getByLabel("Опишите задачу").fill("Увидел вас в Threads, нужна оценка квартиры");
  await page.getByLabel(/Даю согласие/).check();
  await page.waitForTimeout(3_200);
  await page.getByRole("button", { name: "Отправить заявку" }).click();
  await expect(page.getByText("Заявка отправлена")).toBeVisible();
  const { rows } = await db.query("SELECT attribution->>'utm_content' AS content FROM requests WHERE name = $1", [name]);
  expect(rows).toEqual([{ content: "threads" }]);

  await page.goto("/admin/vhod");
  await page.getByLabel("Логин").fill(E2E_ADMIN_LOGIN);
  await page.getByLabel("Пароль").fill(E2E_ADMIN_PASSWORD);
  await completeAdminLogin(page);
  await page.waitForURL(/\/admin$/);
  await page.getByRole("navigation", { name: "Разделы панели" }).getByRole("link", { name: "Маркетинг" }).click();
  await expect(page.getByRole("heading", { name: "Маркетинг", level: 1 })).toBeVisible();
  await page.getByRole("navigation", { name: "Разделы маркетинга" }).getByRole("link", { name: "Короткие ссылки" }).click();
  await expect(page.getByTestId("marketing-row-threads-vera")).toContainText("Вера, HR");
  await expect(page.getByTestId("marketing-row-threads")).toContainText("Владелец");
  await expect(page.getByTestId("marketing-clicks-threads")).toHaveText("1");
  await expect(page.getByTestId("marketing-requests-threads")).toHaveText("1");
  await expect(page.getByTestId("marketing-row-threads-vera")).toContainText("https://intsoftholding.ru/go/threads-vera");
  page.once("dialog", dialog => dialog.accept());
  await page.getByTestId("marketing-row-threads-vera").getByRole("button", { name: "Удалить ссылку" }).click();
  await expect(page.getByTestId("marketing-row-threads-vera")).toHaveCount(0);
  expect(await clicks("threads-vera")).toBe(0);
});

test("оплата из маркетинга отображается в финансах и аналитике по месяцу платежа", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin/vhod");
  await page.getByLabel("Логин").fill(E2E_ADMIN_LOGIN);
  await page.getByLabel("Пароль").fill(E2E_ADMIN_PASSWORD);
  await completeAdminLogin(page);
  await page.waitForURL(/\/admin$/);
  await page.goto("/admin/marketing?month=2026-05");

  const title = "Проверка оплаты Авито";
  const campaigns = page.getByRole("region", { name: "Кампании", exact: true });
  const create = campaigns.locator("details").first();
  if (!(await create.evaluate(node => (node as HTMLDetailsElement).open))) await create.locator("summary").first().click();
  await create.getByLabel("Название кампании").fill(title);
  await create.getByLabel("Площадка").selectOption("avito");
  await create.getByLabel("Дата начала").fill("2026-05-01");
  await create.getByRole("button", { name: "Добавить кампанию" }).click();
  await expect(campaigns.getByRole("heading", { name: title })).toBeVisible();
  const card = campaigns.locator("article").filter({ has: page.getByRole("heading", { name: title }) });
  await card.getByText("Указать бюджет на месяц").click();
  await card.getByLabel("План на выбранный месяц, ₽").fill("5000");
  const deleteBudget = card.getByRole("button", { name: "Удалить бюджет" });
  await expect(deleteBudget).toBeVisible();
  page.once("dialog", dialog => dialog.accept());
  await deleteBudget.click();
  await expect(deleteBudget).toHaveCount(0);
  await expect(card.getByLabel("План на выбранный месяц, ₽")).toHaveValue("");

  await card.getByRole("link", { name: "Записать оплату подписки" }).click();
  const payments = page.getByRole("region", { name: "Оплаты за рекламу" });
  const paymentForm = payments.locator("form").filter({ has: page.getByRole("button", { name: "Записать оплату" }) });
  await expect(paymentForm.getByLabel("Кампания")).not.toHaveValue("");
  await expect(paymentForm.getByLabel("Вид оплаты")).toHaveValue("avito_subscription");
  await paymentForm.getByLabel("Сумма, ₽").fill("3 500,50");
  await paymentForm.getByLabel("Дата оплаты").fill("2026-05-28");
  await paymentForm.getByText("Месяц размещения и примечание").click();
  await paymentForm.getByLabel("Месяц размещения", { exact: true }).fill("2026-06");
  await paymentForm.getByRole("button", { name: "Записать оплату" }).click();
  await expect(payments.getByTestId("ad-payment-total")).toContainText(/3\s500,50/);
  await expect(paymentForm.getByLabel("Сумма, ₽")).toHaveValue("");
  await paymentForm.getByLabel("Вид оплаты").selectOption("avito_listing");
  await paymentForm.getByLabel("Сумма, ₽").fill("29,50");
  await paymentForm.getByRole("button", { name: "Записать оплату" }).click();
  await expect(payments.getByTestId("ad-payment-total")).toContainText(/3\s530/);
  await expect(payments.getByText("Месячная подписка", { exact: true }).locator("..").filter({ has: page.locator("dd") })).toContainText(/3\s500,50/);
  await expect(payments.getByText("Плата за объявления", { exact: true }).locator("..").filter({ has: page.locator("dd") })).toContainText(/29,50/);

  await page.goto("/admin/plan-prodazh?period=2026-05&view=expenses");
  const ledger = page.getByRole("list", { name: "Расходы за месяц" });
  await expect(ledger.getByText(`Маркетинг · ${title}`, { exact: true })).toHaveCount(2);
  await expect(ledger.getByRole("link", { name: "В маркетинг" })).toHaveCount(2);
  await page.goto("/admin/plan-prodazh?period=2026-06&view=expenses");
  await expect(page.getByText(`Маркетинг · ${title}`, { exact: true })).toHaveCount(0);

  await page.goto("/admin/analitika?view=period&from=2026-05-01&to=2026-06-30");
  const monthly = page.getByRole("region", { name: "Расходы по месяцам" });
  await expect(monthly.getByText(/Маркетинг 3\s530/)).toBeVisible();
  await page.goto("/admin/analitika?week=2026-05-25&detail=expenses");
  await expect(page.getByText(title, { exact: true })).toHaveCount(2);

  await page.goto("/admin/marketing?view=payments&month=2026-05");
  const payment = payments.locator("summary").filter({ hasText: /^29,50\s*₽/ });
  await payment.click();
  page.once("dialog", dialog => dialog.accept());
  await payments.getByRole("button", { name: "Удалить оплату" }).click();
  await expect(payments.getByTestId("ad-payment-total")).toContainText(/3\s500,50/);
  await page.getByRole("navigation", { name: "Разделы маркетинга" }).getByRole("link", { name: "Кампании" }).click();
  await campaigns.getByText("Редактировать кампанию").click();
  page.once("dialog", dialog => dialog.accept());
  await campaigns.getByRole("button", { name: "Удалить кампанию" }).click();
  await expect(campaigns.getByRole("heading", { name: title })).toHaveCount(0);
  await page.goto("/admin/plan-prodazh?period=2026-05&view=expenses");
  await expect(page.getByText(`Маркетинг · ${title}`, { exact: true })).toHaveCount(0);
});
