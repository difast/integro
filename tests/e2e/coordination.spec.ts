import { completeAdminLogin } from "./integrations";
import { expect, test } from "@playwright/test";
import { E2E_ADMIN_LOGIN, E2E_ADMIN_PASSWORD } from "../../playwright.config";

test.skip(!process.env.TEST_DATABASE_URL, "TEST_DATABASE_URL is not set");

test("Координация: регламент доступен в CRM и читается с телефона", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin/koordinatsiya");
  await expect(page).toHaveURL(/\/admin\/vhod$/);
  await expect(page.getByRole("heading", { name: "Координация", exact: true })).toHaveCount(0);

  await page.getByLabel("Логин").fill(E2E_ADMIN_LOGIN);
  await page.getByLabel("Пароль").fill(E2E_ADMIN_PASSWORD);
  await completeAdminLogin(page);
  await page.waitForURL(/\/admin$/);
  await page.getByLabel("Меню CRM").click();
  await page.getByRole("navigation", { name: "Разделы панели" }).getByRole("link", { name: "Координация", exact: true }).click();

  await expect(page.getByRole("heading", { name: "Координация", exact: true })).toBeVisible();
  const regulation = page.getByRole("article", { name: /Регламент координации и сопровождения заказов/ });
  await expect(regulation.getByRole("region", { name: /^\d+\./ })).toHaveCount(11);
  await expect(regulation.getByRole("table")).toHaveCount(3);
  const checkboxes = regulation.getByRole("checkbox");
  await expect(checkboxes).toHaveCount(26);
  await expect(checkboxes.first()).toBeDisabled();
  await expect(regulation.getByText("Исполнитель — доработка:", { exact: true })).toBeVisible();
  await expect(regulation.getByText(/Инструкция для Codex/)).toHaveCount(0);

  await page.getByRole("navigation", { name: "Содержание регламента" }).getByRole("link", { name: "2. Получение заказа" }).click();
  await expect(page).toHaveURL(/#section-2$/);
  await expect(regulation.getByRole("heading", { name: "Чек-лист приёма" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Сделки и передача заказов" })).toHaveAttribute("href", "/admin/otdel-prodazh");
  await expect(page.getByRole("link", { name: "База исполнителей" })).toHaveAttribute("href", "/admin/ispolniteli");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
