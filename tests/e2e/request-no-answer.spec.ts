import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { E2E_ADMIN_LOGIN, E2E_ADMIN_PASSWORD } from "../../playwright.config";
import { completeAdminLogin } from "./integrations";

const databaseUrl = process.env.TEST_DATABASE_URL;
test.skip(!databaseUrl, "TEST_DATABASE_URL is not set");

test("недозвон ставит отдельный этап и виден вместе с актуальными контактами", async ({ page }) => {
  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  const key = randomUUID();
  const name = "Клиент после уточнения";
  const phone = "+7 900 412-56-79";
  const email = "updated-contact@example.test";
  try {
    await page.goto("/admin/vhod");
    await page.getByLabel("Логин").fill(E2E_ADMIN_LOGIN);
    await page.getByLabel("Пароль").fill(E2E_ADMIN_PASSWORD);
    await completeAdminLogin(page);
    const { rows: [request] } = await db.query<{ id: string }>(`
      INSERT INTO requests(submission_key,name,service_title,message,consent_revision,stage)
      VALUES($1,'Первичный клиент','Другое','','test','negotiation') RETURNING id
    `, [key]);
    if (!request) throw new Error("Тестовая заявка не создана");
    const path = `/admin/zayavki/${request.id}`;

    await page.goto(path);
    const work = page.getByRole("region", { name: "Работа с заявкой" });
    const status = work.getByRole("combobox", { name: "Статус обработки" });
    const stage = work.getByRole("combobox", { name: "Этап", exact: true });
    const layout = await work.evaluate(element => {
      const workflow = element.querySelector("select[name=status]")!.getBoundingClientRect();
      const contact = element.querySelector("input[name=name]")!.getBoundingClientRect();
      return contact.left > workflow.left;
    });
    expect(layout).toBe(true);
    await work.getByRole("textbox", { name: "Имя клиента" }).fill(name);
    await work.getByRole("textbox", { name: "Телефон" }).fill(phone);
    await work.getByRole("textbox", { name: "Электронная почта" }).fill(email);
    await status.selectOption("no_answer");
    await expect(stage).toHaveValue("no_answer");
    await expect(stage).toBeDisabled();
    await work.getByRole("button", { name: "Сохранить изменения" }).click();
    await expect(page.getByText("Изменения сохранены.")).toBeVisible();
    const current = await db.query("SELECT stage,status,stage_before_no_answer,loss_reason_id FROM requests WHERE id=$1", [request.id]);
    expect(current.rows[0]).toMatchObject({ stage: "no_answer", status: "no_answer", stage_before_no_answer: "negotiation", loss_reason_id: null });

    await page.goto("/admin?r=1");
    const overview = page.getByRole("navigation", { name: "Сводка по этапам заявки" });
    await overview.getByRole("link", { name: /Не дозвонились/ }).click();
    await expect(page.getByRole("row", { name: new RegExp(name) })).toBeVisible();
    await overview.getByRole("link", { name: /Завершены/ }).click();
    await expect(page.getByRole("row", { name: new RegExp(name) })).toHaveCount(0);

    await page.goto(`/admin/rassylki?q=${encodeURIComponent(email)}`);
    const contact = page.getByRole("row", { name: new RegExp(name) });
    await expect(contact.getByRole("link", { name })).toHaveAttribute("href", path);
    await expect(contact.getByText(phone)).toBeVisible();
    await expect(contact.getByText("Не дозвонились")).toHaveClass(/bg-yellow-100/);

    await page.goto(path);
    await status.selectOption("in_progress");
    await expect(stage).toHaveValue("negotiation");
    await work.getByRole("button", { name: "Сохранить изменения" }).click();
    await expect(page.getByText("Изменения сохранены.")).toBeVisible();
    await page.goto(`/admin/rassylki?q=${encodeURIComponent(email)}`);
    await expect(contact.getByText("Не дозвонились")).toHaveCount(0);
  } finally {
    await db.query("DELETE FROM requests WHERE submission_key=$1", [key]);
    await db.end();
  }
});
