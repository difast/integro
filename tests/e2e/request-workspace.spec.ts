import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { E2E_ADMIN_LOGIN, E2E_ADMIN_PASSWORD } from "../../playwright.config";
import { completeAdminLogin } from "./integrations";

const dbUrl = process.env.TEST_DATABASE_URL;
test.skip(!dbUrl, "TEST_DATABASE_URL is not set");

test("пустая заявка, отметка об отсутствии почты, этапы и двусторонняя связь с кампанией", async ({ page }) => {
  await page.goto("/admin/vhod");
  await page.getByLabel("Логин").fill(E2E_ADMIN_LOGIN);
  await page.getByLabel("Пароль").fill(E2E_ADMIN_PASSWORD);
  await completeAdminLogin(page);

  const db = new Client({ connectionString: dbUrl });
  await db.connect();
  const campaign = randomUUID();
  const slug = `ad-${campaign}`;
  const title = "Авито — тестовая кампания";
  const name = "Тестовый клиент Авито";
  const idOf = () => new URL(page.url()).pathname.split("/").at(-1)!;
  const cleanup: string[] = [];
  try {
    const { rows: [link] } = await db.query(`
      INSERT INTO marketing_links (slug,title,target_path,utm_source,utm_medium,utm_campaign)
      VALUES ($1,$2,'/','avito','cpc',$1) RETURNING id
    `, [slug,title]);
    await db.query("INSERT INTO ad_campaigns(id,link_id,platform,status,starts_on) VALUES($1,$2,'avito','active',current_date)", [campaign,link.id]);

    await page.goto("/admin/zayavki/novaya");
    await expect(page.locator("form").getByRole("combobox", { name: "Направление", exact: true }).locator("option")).toHaveText([
      "Не выбрано", "Судебная экспертиза", "Экспертные исследования", "Другое",
    ]);
    await expect(page.locator("main form [required]")).toHaveCount(0);
    await page.getByRole("button", { name: "Создать заявку", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Без имени", exact: true })).toBeVisible();
    cleanup.push(idOf());

    await page.goto("/admin/marketing?view=campaigns");
    await page.locator(`article[id="campaign-${campaign}"]`).getByRole("link", { name: "Новая заявка", exact: true }).click();
    await page.getByLabel("Имя клиента").fill(name);
    await expect(page.getByRole("combobox", { name: "Канал обращения", exact: true })).toHaveValue("avito");
    await page.getByRole("combobox", { name: "Направление", exact: true }).selectOption("other");
    await page.getByLabel("У клиента нет почты").check();
    await expect(page.getByRole("textbox", { name: "Электронная почта", exact: true })).toBeDisabled();
    await expect(page.getByRole("combobox", { name: "Рекламная кампания", exact: true })).toHaveValue(campaign);
    await page.getByRole("button", { name: "Создать заявку", exact: true }).click();
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
    const id = idOf();
    cleanup.push(id);
    expect((await db.query("SELECT channel,service,email,email_unavailable,stage FROM requests WHERE id=$1",[id])).rows[0]).toEqual({
      channel: "avito", service: "other", email: "", email_unavailable: true, stage: "request",
    });

    const status = page.getByRole("combobox", { name: "Статус обработки", exact: true });
    await expect(status.locator("option")).toHaveText(["Открыта", "В процессе", "Не дозвонились", "Закрыта"]);
    await status.selectOption("done");
    await page.getByRole("combobox", { name: "Этап", exact: true }).selectOption("negotiation");
    await page.getByLabel("Суть обращения").fill("Проверить ремонт после приёмки");
    await expect(page.getByRole("button", { name: "Сохранить изменения", exact: true })).toHaveCount(0);
    await expect(page.getByText("Изменения сохранены.")).toBeVisible();
    await expect(page.getByText("Проверить ремонт после приёмки", { exact: true }).first()).toBeVisible();
    await page.getByLabel("Внутренние заметки").fill("Уточнить удобное время звонка");
    await page.getByRole("link", { name: "Все заявки" }).click();
    await expect(page).toHaveURL(/\/admin(?:\?|$)/);
    expect((await db.query("SELECT notes FROM requests WHERE id=$1", [id])).rows[0].notes).toBe("Уточнить удобное время звонка");
    const overview = page.getByRole("navigation",{name:"Сводка по этапам заявки"});
    await overview.getByRole("link",{name:/В работе/}).click();
    await expect(page.getByRole("link",{name:new RegExp(name)})).toBeVisible();
    await overview.getByRole("link",{name:/Завершены/}).click();
    await expect(page.getByRole("link",{name:new RegExp(name)})).toHaveCount(0);

    await page.goto(`/admin/zayavki/${id}`);
    await page.getByRole("link",{name:title,exact:true}).click();
    const campaignCard = page.locator(`article[id="campaign-${campaign}"]`);
    await expect(campaignCard.getByText(/Уникальных клиентов за всё время\s*1/)).toBeVisible();
    const linked = campaignCard.getByRole("region",{name:"Связанные заявки"}).getByRole("link",{name:new RegExp(name)});
    await expect(linked).toHaveAttribute("href", `/admin/zayavki/${id}`);
    await linked.click();
    await expect(page.getByRole("heading",{name,exact:true})).toBeVisible();
    await page.getByRole("link", { name: "Отдел продаж", exact: true }).last().click();
    await expect(page.locator("#request").getByRole("link", { name: title, exact: true })).toBeVisible();
    await page.locator("#request").getByRole("link", { name: "Редактировать в заявке" }).click();
    await page.getByRole("combobox", { name: "Источник заявки", exact: true }).selectOption("exclude");
    await expect(page.getByText("Источник сохранён.")).toBeVisible();
    await page.getByRole("link", { name: "Отдел продаж", exact: true }).last().click();
    await expect(page.locator("#request")).toContainText("Источник не подтверждён");
    await page.goto(`/admin/marketing?view=campaigns&campaign=${campaign}`);
    await expect(campaignCard.getByText(/Уникальных клиентов за всё время\s*0/)).toBeVisible();
    await expect(campaignCard.getByRole("link",{name:new RegExp(name)})).toHaveCount(0);
    await campaignCard.getByText("Редактировать кампанию", { exact: true }).click();
    await campaignCard.getByLabel("Название кампании").fill(title + " (обновлена)");
    await expect(campaignCard.getByRole("heading", { name: title + " (обновлена)", exact: true })).toBeVisible();
    await campaignCard.getByLabel("Аккаунт или место размещения").fill("Основной профиль");
    await expect.poll(async () => (await db.query("SELECT placement FROM ad_campaigns WHERE id=$1", [campaign])).rows[0].placement)
      .toBe("Основной профиль");

    await page.goto(`/admin/zayavki/${id}`);
    await db.query("UPDATE requests SET notes=$2, updated_at=now() WHERE id=$1", [id, "Правка другого менеджера"]);
    await page.getByLabel("Внутренние заметки").fill("Мой черновик");
    await expect(page.getByText(/Карточку изменили в другом окне/)).toBeVisible();
    await expect(page.getByLabel("Внутренние заметки")).toHaveValue("Мой черновик");
    expect((await db.query("SELECT notes FROM requests WHERE id=$1", [id])).rows[0].notes).toBe("Правка другого менеджера");
  } finally {
    await db.query("DELETE FROM requests WHERE id=ANY($1::uuid[]) OR name=$2", [cleanup,name]);
    await db.query("DELETE FROM ad_campaigns WHERE id=$1", [campaign]);
    await db.query("DELETE FROM marketing_links WHERE slug=$1", [slug]);
    await db.end();
  }
});
