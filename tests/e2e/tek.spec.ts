import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { E2E_ADMIN_LOGIN, E2E_ADMIN_PASSWORD, E2E_MANAGER_LOGIN, E2E_MANAGER_PASSWORD } from "../../playwright.config";

test.skip(!process.env.INTEGRO_TEK_E2E,"Требуется пустая тестовая база CRM.");

test("сервер подготавливает схему ТЭК до открытия CRM", async () => {
  const db = new Client({connectionString:process.env.TEST_DATABASE_URL});
  await db.connect();
  try {
    await expect.poll(async () => (await db.query(
      "SELECT to_regclass('public.requests') IS NOT NULL AND to_regclass('tek.sources') IS NOT NULL AS ready",
    )).rows[0]?.ready).toBe(true);
    await expect.poll(async () => Number((await db.query(
      "SELECT count(*) FROM tek.origins WHERE source='osm_moscow'",
    )).rows[0]?.count), {timeout:20000}).toBeGreaterThan(0);
  } finally {
    await db.end();
  }
});

test("ТЭК в основном меню, ручной ввод, проверка, изоляция и экспорт", async ({page,request})=>{
  expect((await request.get("/api/tek/export?kind=customers")).status()).toBe(403);
  expect((await request.post("/api/tek/worker")).status()).toBe(401);
  await page.goto("/admin/vhod");
  await page.getByLabel("Логин").fill(E2E_ADMIN_LOGIN);
  await page.getByLabel("Пароль").fill(E2E_ADMIN_PASSWORD);
  await page.getByRole("button",{name:"Войти"}).click();
  await page.waitForURL(/\/admin$/);
  await page.getByRole("navigation",{name:"Разделы панели"}).getByRole("link",{name:"ТЭК",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Дашборд",exact:true})).toBeVisible();
  const nav=page.getByRole("navigation",{name:"Разделы ТЭК"});
  await expect(nav.getByRole("link")).toHaveCount(10);
  await nav.getByRole("link",{name:"База заказчиков",exact:true}).click();
  await page.getByRole("link",{name:"Добавить запись",exact:true}).click();
  await page.getByLabel("Название",{exact:true}).fill("Проверочный завод ТЭК");
  await page.getByLabel("ИНН",{exact:true}).fill("1234567890");
  await page.getByLabel("Регион",{exact:true}).first().fill("Москва");
  await page.getByRole("button",{name:"Добавить запись",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Проверочный завод ТЭК",exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Подтвердить актуальность"}).click();
  await expect(page.getByText("Актуально",{exact:true}).first()).toBeVisible();
  const exported=await page.request.get("/api/tek/export?kind=customers&q=Проверочный&format=json");
  expect(exported.ok()).toBe(true);
  expect(await exported.json()).toEqual([expect.objectContaining({name:"Проверочный завод ТЭК",state:"current"})]);
  await nav.getByRole("link",{name:"Дашборд",exact:true}).click();
  await expect(page.getByText("Уникальные заказчики",{exact:true})).toBeVisible();
  await nav.getByRole("link",{name:"Настройки и интеграции",exact:true}).click();
  await page.getByLabel("Источник данных",{exact:true}).fill("Разрешённая тестовая выгрузка");
  await page.getByLabel("Файл",{exact:true}).setInputFiles({
    name:"customers.csv", mimeType:"text/csv", buffer:Buffer.from("Название;ИНН\nТестовый импорт;1234567891"),
  });
  await page.getByRole("button",{name:"К сопоставлению колонок"}).click();
  await expect(page.getByRole("heading",{name:/Сопоставление колонок/})).toBeVisible();
  await page.getByRole("button",{name:"Проверить сопоставление"}).click();
  await expect(page.getByText("Будет добавлена",{exact:false})).toBeVisible();
  await page.getByRole("button",{name:"Импортировать",exact:true}).click();
  await expect(page.getByText("Импорт завершён",{exact:false})).toBeVisible();
  await page.goto("/admin");
  await expect(page.getByText("Проверочный завод ТЭК",{exact:true})).toHaveCount(0);
});

test("Менеджеру без отдельного допуска скрыт модуль ТЭК",async ({page})=>{
  await page.goto("/admin/vhod");
  await page.getByLabel("Логин").fill(E2E_MANAGER_LOGIN);
  await page.getByLabel("Пароль").fill(E2E_MANAGER_PASSWORD);
  await page.getByRole("button",{name:"Войти"}).click();
  await page.waitForURL(/\/admin$/);
  await expect(page.getByRole("navigation",{name:"Разделы панели"}).getByRole("link",{name:"ТЭК",exact:true})).toHaveCount(0);
  await page.goto("/admin/tek/customers");
  await expect(page.getByText("У вашей учётной записи нет доступа к проекту ТЭК.")).toBeVisible();
  expect((await page.request.get("/api/tek/export?kind=customers",{maxRetries:2})).status()).toBe(403);
});
