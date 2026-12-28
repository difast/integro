import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { E2E_ADMIN_LOGIN, E2E_ADMIN_PASSWORD } from "../../playwright.config";
import { completeAdminLogin, mockCaptchaWidget } from "./integrations";

const databaseUrl = process.env.TEST_DATABASE_URL;
test.skip(!databaseUrl, "TEST_DATABASE_URL is not set");

test("согласие формы, подтверждение подписки, редактор CRM и отписка", async ({ page, context }) => {
  await mockCaptchaWidget(context);
  await context.addInitScript(() => localStorage.setItem("integro-cookie-notice", "accepted-v1"));
  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  const name = `Подписчик ${Date.now()}`;
  const email = `fixture-${Date.now()}@example.test`;
  const subject = `Новости ${Date.now()}`;
  try {
    await page.goto("/kontakty");
    const form = page.getByRole("main");
    const optIn = form.locator('input[name="mailingConsent"]');
    await expect(optIn).not.toBeChecked();
    await expect(optIn).not.toHaveAttribute("required", "");
    await form.getByLabel("Как к вам обращаться").fill(name);
    await form.getByLabel("Телефон").fill("+7 900 555-73-28");
    await form.getByLabel("Электронная почта").fill(email);
    await form.locator('input[name="consent"]').check();
    await optIn.check();
    await page.waitForTimeout(3_200);
    await form.getByRole("button", { name: "Отправить заявку", exact: true }).click();
    await expect(form.getByText(/Заявка отправлена/)).toBeVisible();
    const { rows: [subscription] } = await db.query(
      "SELECT request_id, confirmation_token, unsubscribe_token, confirmed_at FROM mailing_subscriptions WHERE email=$1", [email],
    );
    expect(subscription.confirmed_at).toBeNull();
    await db.query("UPDATE requests SET review_completed_at=now() WHERE id=$1", [subscription.request_id]);
    await db.query("UPDATE mailing_subscriptions SET confirmation_started_at=now() WHERE email=$1", [email]);

    await page.goto(`/rassylka?action=confirm&token=${subscription.confirmation_token}`);
    expect((await db.query("SELECT confirmed_at FROM mailing_subscriptions WHERE email=$1", [email])).rows[0].confirmed_at).toBeNull();
    await page.getByRole("button", { name: "Подтвердить подписку" }).click();
    await expect(page.getByRole("heading", { name: "Подписка подтверждена" })).toBeVisible();

    await page.goto("/admin/rassylki");
    await page.getByLabel("Логин").fill(E2E_ADMIN_LOGIN);
    await page.getByLabel("Пароль").fill(E2E_ADMIN_PASSWORD);
    await completeAdminLogin(page);
    await page.goto("/admin/rassylki");
    await expect(page.getByRole("table").getByText(email, { exact: true })).toBeVisible();
    await page.getByRole("navigation", { name: "Контакты и рассылки" }).getByRole("link", { name: "Рассылки", exact: true }).click();
    await page.getByLabel("Тема письма").fill(subject);
    await page.getByLabel("Текст письма").fill("Добрый день! Это тест оформления.");
    await page.getByRole("button", { name: "Предпросмотр" }).click();
    await expect(page.frameLocator('iframe[title="Фирменное оформление письма"]').getByText("Отписаться от рассылки")).toBeVisible();
    await page.getByLabel(/Подтверждаю отправку/).check();
    await page.getByRole("button", { name: "Запустить рассылку" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Рассылка поставлена в очередь" })).toBeVisible();
    expect((await db.query("SELECT email FROM mailing_recipients d JOIN mailing_campaigns c ON c.id=d.campaign_id WHERE c.subject=$1", [subject])).rows).toEqual([{ email }]);

    const unsubscribe = await page.request.post(`/api/mailing/unsubscribe?token=${subscription.unsubscribe_token}`, {
      form: { "List-Unsubscribe": "One-Click" },
    });
    expect(unsubscribe.status()).toBe(204);
    expect((await db.query("SELECT unsubscribed_at FROM mailing_subscriptions WHERE email=$1", [email])).rows[0].unsubscribed_at).not.toBeNull();
  } finally {
    await db.query("DELETE FROM mailing_campaigns WHERE subject=$1", [subject]);
    await db.query("DELETE FROM requests WHERE name=$1", [name]);
    await db.end();
  }
});
