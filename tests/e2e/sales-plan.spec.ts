import { completeAdminLogin } from "./integrations";
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { E2E_ADMIN_LOGIN, E2E_ADMIN_PASSWORD } from "../../playwright.config";

/** План продаж: доступ, ввод, сохранение, восстановление, месяцы, ручной факт, автоматический факт, ошибки, телефон. */
const DATABASE_URL = process.env.TEST_DATABASE_URL;
test.skip(!DATABASE_URL, "TEST_DATABASE_URL is not set");

const db = new Client({ connectionString: DATABASE_URL });
const PERIOD = "2031-03";
const strip = (s: string | null) => (s ?? "").replace(/ | /g, " ");

test.beforeAll(async () => {
  await db.connect();
  for (let i = 0; i < 20; i++) {
    const { rows } = await db.query("SELECT to_regclass('public.finance_expenses') AS t");
    if (rows[0].t) break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  await db.query("TRUNCATE finance_expenses, sales_plans, monthly_revenue_plans, admin_sessions, admin_login_attempts CASCADE");
  await db.query("DELETE FROM requests WHERE created_at >= '2031-01-01'");
});

test.afterAll(async () => {
  await db.end();
});

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => localStorage.setItem("integro-cookie-notice", "accepted-v1"));
});

async function login(page: Page) {
  await page.goto("/admin/vhod");
  await page.getByLabel("Логин").fill(E2E_ADMIN_LOGIN);
  await page.getByLabel("Пароль").fill(E2E_ADMIN_PASSWORD);
  await completeAdminLogin(page);
  await page.waitForURL(/\/admin$/);
}

test("без входа план продаж недоступен", async ({ page }) => {
  await page.goto(`/admin/plan-prodazh?period=${PERIOD}`);
  await expect(page).toHaveURL(/\/admin\/vhod$/);
});

test("план и факт: живые расчёты, сохранение, восстановление после перезагрузки, независимость месяцев", async ({ page }) => {
  await login(page);
  await page.getByRole("link", { name: "Финансы" }).click();
  await expect(page.getByRole("heading", { name: "Финансы" })).toBeVisible();
  await page.goto(`/admin/plan-prodazh?period=${PERIOD}`);
  await expect(page.getByRole("button", { name: "Март 2031" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Разделы финансов" }).getByRole("link", { name: "Направления" })).toHaveCount(0);
  await page.getByRole("link", { name: "Внести план выручки" }).click();
  const direction = page.getByLabel("Направление", { exact: true });
  await expect(direction).toHaveValue("overview");
  await expect(direction.locator("option", { hasText: /^Оценка$/ })).toHaveCount(0);
  await page.getByLabel("Экспертные исследования: Выручка, ₽ — план").fill("1 000 000");
  await expect(page.getByTestId("kpi-revenue-plan")).toHaveText("1 000 000 ₽");
  await direction.selectOption("sud_zaklyuchenie");
  await expect(page.getByLabel("Экспертные исследования: Выручка, ₽ — план")).toHaveValue("1 000 000");
  await page.getByLabel("Экспертные исследования: Продажи, шт. — план").fill("20");
  await page.getByLabel("Экспертные исследования: Лиды, шт. — план").fill("100");
  await direction.selectOption("sud_ekspertiza");
  await page.getByLabel("Судебная экспертиза: Выручка, ₽ — план").fill("500000");
  await page.getByLabel("Судебная экспертиза: Продажи, шт. — план").fill("5");
  await page.getByRole("link", { name: "Обзор" }).click();
  await expect(page.getByTestId("finance-plan")).toHaveText("—");
  await page.getByRole("link", { name: "План выручки", exact: true }).click();
  await direction.selectOption("overview");
  // Итоги черновика пересчитываются без сохранения и сохраняются при переключении раздела.
  expect(strip(await page.getByTestId("kpi-revenue-plan").textContent())).toBe("1 500 000 ₽");
  await expect(page.getByTestId("kpi-sales-plan")).toHaveText("25");
  await expect(page.getByTestId("plan-save-status")).toContainText("несохранённые");

  // Отрицательное значение не принимается.
  await direction.selectOption("sud_ekspertiza");
  await page.getByLabel("Судебная экспертиза: Лиды, шт. — план").fill("-3");
  await expect(page.getByText("Не может быть отрицательным")).toBeVisible();
  await expect(page.getByRole("button", { name: "Сохранить" })).toBeDisabled();
  await page.getByLabel("Судебная экспертиза: Лиды, шт. — план").fill("");

  // Ручной факт по экспертным исследованиям.
  await direction.selectOption("sud_zaklyuchenie");
  for (const metric of ["Выручка, ₽", "Продажи, шт.", "Лиды, шт."]) {
    await page.getByLabel(`Источник факта: ${metric}`).selectOption("manual");
  }
  await page.getByLabel("Экспертные исследования: Выручка, ₽ — факт (вручную)").fill("1200000");
  await page.getByLabel("Экспертные исследования: Продажи, шт. — факт (вручную)").fill("25");
  await page.getByLabel("Экспертные исследования: Лиды, шт. — факт (вручную)").fill("80");
  const detail = page.getByRole("region", { name: "Направление «Экспертные исследования»" });
  await expect(detail.getByRole("term").filter({ hasText: "Средний чек" }).locator("..")).toContainText("50 000");
  await expect(detail.getByRole("term").filter({ hasText: "Средний чек" }).locator("..")).toContainText("48 000");
  await expect(detail.getByRole("term").filter({ hasText: "Конверсия" }).locator("..")).toContainText("+11,3 п.п.");
  await expect(detail.getByLabel("Итоги: Выручка, ₽")).toContainText("120,0 %");

  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByTestId("plan-save-status")).toContainText("Сохранено");
  const rows = await db.query("SELECT direction_id, revenue_plan::text, sales_fact, revenue_fact_source FROM sales_plans WHERE period = '2031-03-01' ORDER BY direction_id");
  expect(rows.rows).toEqual([
    { direction_id: "sud_ekspertiza", revenue_plan: "500000.00", sales_fact: null, revenue_fact_source: "auto" },
    { direction_id: "sud_zaklyuchenie", revenue_plan: "1000000.00", sales_fact: 25, revenue_fact_source: "manual" },
  ]);

  await page.reload();
  await direction.selectOption("sud_zaklyuchenie");
  await expect(page.getByLabel("Экспертные исследования: Выручка, ₽ — план")).toHaveValue("1000000");
  await direction.selectOption("sud_ekspertiza");
  await expect(page.getByLabel("Судебная экспертиза: Продажи, шт. — план")).toHaveValue("5");
  await expect(page.getByLabel("Судебная экспертиза: Лиды, шт. — план")).toHaveValue("");
  await direction.selectOption("overview");
  expect(strip(await page.getByTestId("kpi-revenue-fact").textContent())).toBe("1 200 000 ₽");
  await expect(page.getByTestId("kpi-conversion")).toHaveText("31,3 %");

  // Следующий месяц пуст; предупреждение о несохранённых изменениях при переходе.
  await direction.selectOption("sud_ekspertiza");
  await page.getByLabel("Судебная экспертиза: Лиды, шт. — план").fill("1");
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.getByRole("link", { name: "Следующий месяц" }).click();
  await expect(page).toHaveURL(new RegExp(`period=${PERIOD}`));
  await page.getByLabel("Судебная экспертиза: Лиды, шт. — план").fill("");
  await page.getByRole("link", { name: "Следующий месяц" }).click();
  await expect(page).toHaveURL(/period=2031-04/);
  await direction.selectOption("sud_zaklyuchenie");
  await expect(page.getByLabel("Экспертные исследования: Выручка, ₽ — план")).toHaveValue("");
  await page.getByLabel("Экспертные исследования: Выручка, ₽ — план").fill("700000");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByTestId("plan-save-status")).toContainText("Сохранено");
  await page.getByRole("link", { name: "Предыдущий месяц" }).click();
  await direction.selectOption("sud_zaklyuchenie");
  await expect(page.getByLabel("Экспертные исследования: Выручка, ₽ — план")).toHaveValue("1000000");
});

test("общий план выручки вводится одной суммой и обновляет отчёты", async ({ page }) => {
  const period = "2026-08";
  await db.query(`INSERT INTO sales_plans (period, direction_id, revenue_plan)
    VALUES ('2026-08-01', 'sud_ekspertiza', 50000)`);
  await login(page);
  await page.goto(`/admin/plan-prodazh?period=${period}`);
  await expect(page.getByTestId("finance-plan")).toHaveText("50 000 ₽");
  await page.getByRole("link", { name: "Внести план выручки" }).click();
  const field = page.getByLabel("Общий план выручки, ₽");
  await field.fill("125 000,50");
  await expect(page.getByText("План выручки сохранён.", { exact: true })).toBeVisible();
  await expect(page.getByTestId("kpi-revenue-plan")).toHaveText("125 000,5 ₽");

  await page.getByRole("link", { name: "Обзор", exact: true }).click();
  await expect(page.getByTestId("finance-plan")).toHaveText("125 000,5 ₽");
  await page.getByRole("link", { name: "Динамика", exact: true }).click();
  await expect(page.getByRole("region", { name: "Динамика по месяцам" })).toContainText("125 000,5 ₽");
  await page.goto("/admin/analitika?week=2026-08-10&detail=payments");
  await expect(page.getByText(/План месяца 125\s+000,5\s+₽/)).toBeVisible();

  await page.goto(`/admin/plan-prodazh?period=${period}&view=plan`);
  await expect(field).toHaveValue("125000,5");
  await field.fill("");
  await expect(page.getByText("План выручки сохранён.", { exact: true })).toBeVisible();
  await expect(page.getByTestId("kpi-revenue-plan")).toHaveText("50 000 ₽");
});

test("ошибка сети: значения не теряются, повтор сохраняет", async ({ page }) => {
  await login(page);
  await page.goto("/admin/plan-prodazh?period=2031-06&view=plan");
  await page.getByLabel("Направление", { exact: true }).selectOption("sud_zaklyuchenie");
  await page.getByLabel("Экспертные исследования: Продажи, шт. — план").fill("7");
  await page.route("**/admin/plan-prodazh**", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByTestId("plan-save-status")).toContainText("Нет связи с сервером");
  await expect(page.getByLabel("Экспертные исследования: Продажи, шт. — план")).toHaveValue("7");
  await page.unroute("**/admin/plan-prodazh**");
  await page.getByRole("button", { name: "Повторить" }).click();
  await expect(page.getByTestId("plan-save-status")).toContainText("Сохранено");
  const { rows } = await db.query("SELECT sales_plan FROM sales_plans WHERE period = '2031-06-01' AND direction_id = 'sud_zaklyuchenie'");
  expect(rows).toEqual([{ sales_plan: 7 }]);
});

test("автоматический факт из оплаченных заявок и классификация заявки без направления", async ({ page }) => {
  const insert = async (service: string, paid: boolean) => {
    const { rows } = await db.query(
      `INSERT INTO requests (submission_key, name, phone, phone_digits, service, service_title, message, consent_revision, created_at,
         payment_status, paid_amount, paid_at, direction_id)
       VALUES ($1, 'Автофакт', '+7 900 111-22-33', '9001112233', $2, 'Услуга', 'Текст заявки', 'test', '2031-05-10T10:00:00Z',
         $3, $4, $5, (SELECT id FROM sales_directions WHERE $2 = ANY (service_slugs)))
       RETURNING id`,
      [randomUUID(), service, paid ? "paid" : "none", paid ? "250000" : null, paid ? "2031-05-12" : null],
    );
    return rows[0].id as string;
  };
  await insert("sudebnaya-ekspertiza", true);
  const unclassified = await insert("", false);

  await login(page);
  await page.goto("/admin/plan-prodazh?period=2031-05&view=plan");
  expect(strip(await page.getByTestId("kpi-revenue-fact").textContent())).toBe("250 000 ₽");
  await expect(page.getByTestId("kpi-sales-fact")).toHaveText("1");
  await expect(page.getByTestId("kpi-leads-fact")).toHaveText("1");
  await expect(page.getByText(/Без направления за месяц: заявок — 1/)).toBeVisible();
  await page.getByLabel("Направление", { exact: true }).selectOption("sud_ekspertiza");
  await page.getByText("Источники и сравнение", { exact: true }).nth(1).click();
  await expect(page.getByText(/Число таких оплаченных заявок/)).toBeVisible();

  await page.goto(`/admin/zayavki/${unclassified}`);
  await page.getByLabel("Направление заявки").selectOption("ekspertnye-issledovaniya");
  await expect(page.getByText("Изменения сохранены.")).toBeVisible();
  const { rows } = await db.query("SELECT direction_id FROM requests WHERE id = $1", [unclassified]);
  expect(rows[0].direction_id).toBe("sud_zaklyuchenie");
  await page.goto("/admin/plan-prodazh?period=2031-05&view=plan");
  await expect(page.getByText(/Без направления за месяц/)).toHaveCount(0);
  await expect(page.getByTestId("kpi-leads-fact")).toHaveText("2");
});

test("расходы, маржа и динамика за выбранный месяц помещаются на экране", async ({ page }) => {
  const period = "2031-07";
  await page.setViewportSize({ width: 1280, height: 720 });
  await db.query(`INSERT INTO sales_plans
    (period, direction_id, revenue_plan, revenue_fact, revenue_fact_source)
    VALUES ('2031-07-01', 'sud_zaklyuchenie', 10000, 8000, 'manual')`);
  await login(page);
  await page.goto(`/admin/plan-prodazh?period=${period}`);
  await expect(page.getByTestId("finance-revenue")).toHaveText("8 000 ₽");
  await expect(page.getByTestId("finance-plan")).toHaveText("10 000 ₽");
  await expect(page.getByRole("region", { name: "Обзор", exact: true }).locator(".crm-plot-reveal").first())
    .toHaveCSS("animation-name", "crm-plot-reveal");
  const noScroll = async () => {
    const overflow = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth - innerWidth,
      height: document.documentElement.scrollHeight - innerHeight,
    }));
    expect(overflow.width).toBeLessThanOrEqual(1);
    expect(overflow.height).toBeLessThanOrEqual(1);
  };
  await noScroll();

  const expenses = page.getByRole("link", { name: "Расходы", exact: true });
  await expenses.click();
  await page.getByRole("button", { name: "Добавить расход" }).click();
  await page.getByLabel("За что заплатили").fill("Выезд эксперта");
  await page.getByLabel("Дата оплаты").fill("2031-07-11");
  await page.getByLabel("Сумма, ₽").fill("2500,50");
  await page.getByRole("button", { name: "Сохранить расход" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Расход добавлен." })).toBeVisible();
  await expect(page.getByRole("list", { name: "Расходы за месяц" })).toContainText("Выезд эксперта");

  await page.getByRole("link", { name: "Обзор", exact: true }).click();
  await expect(page.getByTestId("finance-expenses")).toHaveText("2 500,5 ₽");
  await expect(page.getByTestId("finance-margin")).toHaveText("5 499,5 ₽");
  await expect(page.getByText("68,7 % от выручки")).toBeVisible();
  const historyLink = page.getByRole("link", { name: "Динамика", exact: true });
  await historyLink.click();
  await expect(historyLink).toHaveAttribute("aria-current", "page");
  const june = page.getByRole("region", { name: "Динамика", exact: true }).getByRole("button", { name: "Июнь 2031" });
  await june.click();
  await expect(june).toHaveAttribute("aria-pressed", "true");
  const revenueSeries = page.getByRole("region", { name: "Динамика", exact: true }).getByRole("button", { name: "Выручка", exact: true });
  await revenueSeries.click();
  await expect(revenueSeries).toHaveAttribute("aria-pressed", "false");

  await expenses.click();
  await page.getByRole("button", { name: "Изменить расход «Выезд эксперта»" }).click();
  await page.getByLabel("Сумма, ₽").fill("9000");
  await page.getByRole("button", { name: "Сохранить расход" }).click();
  await expect(page.getByText("Расход сохранён.")).toBeVisible();
  const overviewLink = page.getByRole("link", { name: "Обзор", exact: true });
  await overviewLink.click();
  await expect(overviewLink).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("finance-margin")).toHaveText("-1 000 ₽");
  await page.getByRole("link", { name: "Следующий месяц" }).click();
  await expect(page).toHaveURL(/period=2031-08$/);
  await expect(page.getByTestId("finance-expenses")).toHaveText("0 ₽");
  await expect(page.getByText("Выручка минус расходы")).toBeVisible();

  await page.getByRole("link", { name: "Предыдущий месяц" }).click();
  await expenses.click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Удалить расход «Выезд эксперта»" }).click();
  await expect(page.getByText("Расходов за этот месяц пока нет.")).toBeVisible();
  await expect(page.getByText("Расход удалён.")).toBeVisible();
  await noScroll();

  for (let i = 1; i <= 6; i++) {
    await db.query("INSERT INTO finance_expenses (id, paid_on, title, amount) VALUES ($1, $2, $3, 10)", [randomUUID(), `2031-07-0${i}`, `Расход ${i}`]);
  }
  await page.reload();
  await expect(page.getByRole("list", { name: "Расходы за месяц" }).getByRole("listitem")).toHaveCount(4);
  await noScroll();
  await page.setViewportSize({ width: 360, height: 740 });
  await noScroll();
  await page.getByRole("link", { name: "Дальше" }).click();
  await expect(page.getByRole("list", { name: "Расходы за месяц" }).getByRole("listitem")).toHaveCount(2);
  await expect(page.getByText("Расход 1", { exact: true })).toBeVisible();
});

test.describe("телефон 360 px", () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });
  test("на обзоре и в редакторе нет прокрутки, ввод доступен", async ({ page }) => {
    await login(page);
    await page.goto(`/admin/plan-prodazh?period=${PERIOD}`);
    const noScroll = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
      expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(1);
    };
    await noScroll();
    await page.getByRole("link", { name: "План выручки", exact: true }).click();
    await page.getByLabel("Направление", { exact: true }).selectOption("sud_zaklyuchenie");
    await page.getByRole("button", { name: "Лиды", exact: true }).click();
    await page.getByLabel("Экспертные исследования: Лиды, шт. — план").fill("40");
    await expect(page.getByRole("button", { name: "Сохранить", exact: true })).toBeInViewport();
    await noScroll();
  });
});
