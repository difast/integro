import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { E2E_MANAGER_LOGIN, E2E_MANAGER_PASSWORD } from "../../playwright.config";
import { completeAdminLogin } from "./integrations";

test.skip(!process.env.TEST_DATABASE_URL, "TEST_DATABASE_URL is not set");

test("второй менеджер видит только разрешённые разделы и не может открыть закрытые по ссылке", async ({ page, baseURL }) => {
  await page.goto("/admin/vhod");
  await page.getByLabel("Логин").fill(E2E_MANAGER_LOGIN);
  await page.getByLabel("Пароль").fill(E2E_MANAGER_PASSWORD);
  await completeAdminLogin(page);

  const visibleSections = ["Заявки", "Обращения", "Веб-чат", "Контакты и рассылки", "Документы", "Уведомления", "Система"];
  const navigation = page.getByRole("navigation", { name: "Разделы панели" });
  await expect(navigation.getByRole("link")).toHaveText([...visibleSections, "На сайт"]);
  await expect(navigation.getByText("Работа с клиентами")).toBeVisible();
  await expect(navigation.getByText("Администрирование")).toBeVisible();
  await expect(navigation.getByText("Продажи и отчёты")).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel("Меню CRM").click();
  await expect(navigation.getByRole("link")).toHaveText([...visibleSections, "На сайт"]);
  await navigation.getByRole("link", { name: "Система", exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/sistema$/);
  await expect(page.getByText("Резервные копии", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Скачать зашифрованную копию", { exact: true })).toHaveCount(0);

  for (const path of [
    "otdel-prodazh", "koordinatsiya", "plan-prodazh", "nalogi", "analitika", "analitika/prichiny",
    "statistika", "marketing", "ispolniteli",
  ]) {
    await page.goto(`/admin/${path}`);
    await expect(page).toHaveURL(/\/admin$/);
  }

  await page.goto("/admin/rassylki?view=compose");
  await expect(page.getByRole("heading", { name: "Новое письмо" })).toBeVisible();
  await page.goto("/admin/ustroystva");
  await expect(page.getByText("Это устройство")).toBeVisible();

  const origin = new URL(baseURL!).origin;
  const id = randomUUID();
  const paths = ["/api/admin/analytics/export", `/api/admin/sales-documents/${id}`, `/api/admin/tax-documents/${id}`];
  for (const path of paths) expect((await page.request.get(path)).status()).toBe(403);
  for (const path of [...paths.slice(1), "/api/admin/backup"]) {
    expect((await page.request.post(path, { headers: { origin } })).status()).toBe(403);
  }
});
