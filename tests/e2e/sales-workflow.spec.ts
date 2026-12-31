import { completeAdminLogin } from "./integrations";
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { E2E_ADMIN_LOGIN, E2E_ADMIN_PASSWORD, E2E_MANAGER_LOGIN, E2E_MANAGER_PASSWORD } from "../../playwright.config";

const url = process.env.TEST_DATABASE_URL;
test.skip(!url, "TEST_DATABASE_URL is not set");
const base = "/admin/otdel-prodazh";

async function login(page: Page, manager = false) {
  await page.goto("/admin/vhod");
  await page.getByLabel("Логин").fill(manager ? E2E_MANAGER_LOGIN : E2E_ADMIN_LOGIN);
  await page.getByLabel("Пароль").fill(manager ? E2E_MANAGER_PASSWORD : E2E_ADMIN_PASSWORD);
  await completeAdminLogin(page);
  await page.waitForURL(/\/admin$/);
}

test("отдел продаж: регламент, библиотека, сохранение КП и доступ к PDF", async ({ page, browser, baseURL, request }) => {
  const db = new Client({ connectionString: url });
  await db.connect();
  const key = randomUUID();
  try {
    await page.goto(base);
    await expect(page).toHaveURL(/\/admin\/vhod$/);
    expect((await request.get("/api/admin/sales-documents/" + key)).status()).toBe(401);
    await login(page);
    await page.getByRole("navigation", { name: "Разделы панели" }).getByRole("link", { name: "Отдел продаж", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Отдел продаж", exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Регламент", exact: true }).click();
    await expect(page.getByRole("heading", { name: /Регламент продаж и обработки клиентских заявок/ })).toBeVisible();
    await page.getByRole("link", { name: "Скрипты", exact: true }).click();
    await page.getByText("6.1 Входящий звонок", { exact: true }).click();
    await expect(page.getByText(/Интегро, здравствуйте!/)).toBeVisible();
    await page.getByRole("link", { name: "Шаблоны КП", exact: true }).click();
    await expect(page.locator("summary").filter({ hasText: /^КП-0[1-4]/ })).toHaveCount(4);
    await page.getByRole("link", { name: "KPI", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Показатели отдела продаж" })).toBeVisible();
    await page.getByRole("link", { name: "Календарь и SLA", exact: true }).click();
    await expect(page.getByRole("button", { name: "Сохранить график и включить SLA" })).toBeVisible();

    const { rows } = await db.query<{ id: string }>(`INSERT INTO requests
      (submission_key,name,email,service,service_title,message,consent_revision)
      VALUES ($1,'Тестовый клиент отдела продаж','proposal@example.test','ekspertnye-issledovaniya','Экспертные исследования','Тестовое обращение','15.12.2026')
      RETURNING id`, [key]);
    const id = rows[0]!.id;
    await page.goto(base + "/" + id);
    await page.getByRole("button", { name: "Открыть карточку отдела продаж" }).click();
    await expect(page.getByRole("heading", { name: "Данные и этап" })).toBeVisible();
    await page.getByText("Заполнить шаблон и сохранить версию").click();
    await page.locator("#commercial").getByLabel("Объект", { exact: true }).fill("Объект из тестовой заявки");
    await expect(page.locator("pre").filter({hasText:"Объект из тестовой заявки"})).toBeVisible();
    await page.getByRole("button", {name:"Сохранить новую версию"}).click();
    await expect(page.getByText(/Версия КП № 1 сохранена/)).toBeVisible();
    await expect(page.getByText(/Версия 1.*Черновик/)).toBeVisible();
    await page.getByLabel("PDF для сделки").setInputFiles({
      name: "document.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF"),
    });
    await page.getByRole("button", { name: "Загрузить PDF" }).click();
    await expect(page.getByText("Документ сохранён.")).toBeVisible();
    const href = await page.getByRole("link", {name:"document.pdf"}).getAttribute("href");
    const ownerDownload = await page.request.get(href!);
    expect(ownerDownload.status()).toBe(200);
    expect(ownerDownload.headers()["content-disposition"]).toContain("attachment");
    await page.getByLabel("Идентификатор платежа").fill("Платёж-1");
    await page.getByLabel("Дата поступления", { exact: true }).fill(new Date().toISOString().slice(0, 10));
    await page.getByLabel("Сумма в RUB", { exact: true }).fill("10000");
    await page.getByLabel("Платёж подтверждён по данным учёта").check();
    await page.getByRole("button", { name: "Зафиксировать поступление" }).click();
    await expect(page.locator("#payments").getByText(/Платёж-1 · 10000.00 RUB/)).toBeVisible();
    await page.getByRole("link", { name: "Исходная заявка и финансы по сделке" }).click();
    await expect(page.locator('input[name="paidAmount"]')).toHaveValue("10000.00");

    const managerContext = await browser.newContext({baseURL,viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    try {
      const manager = await managerContext.newPage();
      await login(manager,true);
      await manager.goto(base + "?view=sla");
      await expect(manager).toHaveURL(/\/admin$/);
      await manager.goto(base + "/" + id);
      await expect(manager).toHaveURL(/\/admin$/);
      expect((await manager.request.get(href!)).status()).toBe(403);
      expect(await manager.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    } finally { await managerContext.close(); }
  } finally {
    await db.query("DELETE FROM requests WHERE submission_key=$1", [key]);
    await db.end();
  }
});

test("данные заявки видны до открытия сделки и обновляются между разделами", async ({ page }) => {
  const db = new Client({ connectionString: url });
  await db.connect();
  const key = randomUUID();
  const name = "Клиент для синхронизации";
  try {
    await login(page);
    const { rows: [request] } = await db.query<{ id: string }>(`INSERT INTO requests
      (submission_key,name,email,service,service_title,message,notes,context,consent_revision)
      VALUES ($1,$2,'previous@example.test','ekspertnye-issledovaniya','Экспертные исследования',
        'Исходный текст','Исходная заметка','Зарегистрирована вручную','15.12.2026') RETURNING id`, [key, name]);
    const id = request!.id;
    await page.goto(base + "/" + id);
    const summary = page.locator("#request");
    await expect(summary).toContainText("previous@example.test");
    await expect(summary).toContainText("Исходный текст");
    await expect(summary).toContainText("Исходная заметка");
    await page.getByRole("button", { name: "Открыть карточку отдела продаж" }).click();
    await expect(page.getByRole("heading", { name: "Данные и этап" })).toBeVisible();

    await summary.getByRole("link", { name: "Редактировать в заявке" }).click();
    const work = page.getByRole("region", { name: "Работа с заявкой" });
    await work.getByRole("textbox", { name: "Имя клиента" }).fill("Актуальный клиент");
    await work.getByRole("textbox", { name: "Телефон" }).fill("+7 (900) 123-67-89");
    await work.getByRole("textbox", { name: "Электронная почта" }).fill("current@example.test");
    await work.getByLabel("Суть обращения").fill("Уточнённый текст обращения");
    await work.getByLabel("Внутренние заметки").fill("Новая заметка менеджера");
    await work.getByLabel("Сумма по договору").fill("45000");
    await work.getByLabel("Статус обработки").selectOption("no_answer");
    await page.getByRole("link", { name: "Отдел продаж", exact: true }).last().click();

    await expect(page).toHaveURL(base + "/" + id);
    await expect(page.getByRole("heading", { name: "Актуальный клиент", exact: true })).toBeVisible();
    for (const text of ["current@example.test", "+7 (900) 123-67-89", "Уточнённый текст обращения", "Новая заметка менеджера", "Не дозвонились"]) {
      await expect(summary).toContainText(text);
    }
    await expect(summary).toContainText(/45\s*000/);
    await expect(summary).not.toContainText("previous@example.test");

    await page.getByRole("link", { name: "Отдел продаж", exact: true }).last().click();
    await page.getByLabel("Поиск по клиенту, телефону или почте").fill("89001236789");
    await page.getByRole("button", { name: "Найти", exact: true }).click();
    const found = page.getByRole("link", { name: "Актуальный клиент", exact: true });
    await expect(found).toBeVisible();
    await expect(found.locator("xpath=ancestor::li")).toContainText("Не дозвонились");
    await found.click();

    await page.getByLabel("Итог разговора или попытки").fill("Клиент ответил");
    await page.getByRole("button", { name: "Зафиксировать попытку" }).click();
    await expect(summary).toContainText("В процессе");
    await page.getByRole("link", { name: "Исходная заявка и финансы по сделке" }).click();
    await expect(work.getByLabel("Статус обработки")).toHaveValue("in_progress");
  } finally {
    await db.query("DELETE FROM requests WHERE submission_key=$1", [key]);
    await db.end();
  }
});
