import { currentPeriod, shiftPeriod } from "../../src/lib/sales-plan/period";
import { completeAdminLogin } from "./integrations";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { E2E_ADMIN_LOGIN, E2E_ADMIN_PASSWORD, E2E_MAX_SECRET } from "../../playwright.config";

/** CRM: доступ к новым разделам, ручная заявка и воронка, аналитика и CSV, центр уведомлений, мобильная админка. */
const DATABASE_URL = process.env.TEST_DATABASE_URL;
test.skip(!DATABASE_URL, "TEST_DATABASE_URL is not set");

const db = new Client({ connectionString: DATABASE_URL });

test.beforeAll(async () => {
  await db.connect();
  for (let i = 0; i < 20; i++) {
    const { rows } = await db.query("SELECT to_regclass('public.contractors') AS t");
    if (rows[0].t) break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  await db.query(
    "TRUNCATE contractors, finance_expenses, sales_plans, requests, request_history, notifications, notification_deliveries, chat_messages, chat_events, chat_clients, admin_sessions, admin_login_attempts CASCADE",
  );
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

async function noHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

test("новые разделы и API закрыты без входа", async ({ page, request }) => {
  for (const path of ["/api/admin/analytics/export", "/api/admin/analytics/export?kind=requests", "/api/admin/notifications"]) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(401);
  }
  for (const path of ["/api/admin/push", "/api/admin/backup"]) {
    const response = await request.post(path, { headers: { origin: "http://localhost:3201" }, data: {} });
    expect([401, 403], path).toContain(response.status());
  }
  for (const path of ["/admin/analitika", "/admin/analitika/prichiny", "/admin/ispolniteli", "/admin/uvedomleniya", "/admin/uvedomleniya/nastroyki", "/admin/veb-chat", "/admin/sistema", "/admin/sistema/zhurnal", "/admin/zayavki/novaya"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/admin\/vhod$/);
  }
});

test("ручная заявка из WhatsApp → этап и сумма → аналитика и CSV", async ({ page }) => {
  await login(page);
  await page.getByRole("link", { name: "Новая заявка" }).click();
  await page.getByLabel("Канал обращения").selectOption("whatsapp");
  await page.getByLabel("Имя клиента").fill("Пётр Ручной");
  await page.getByRole("textbox", { name: "Телефон" }).fill("+7 911 000-11-22");
  await page.getByLabel("Суть обращения").fill("=1+1 Оценка дома для суда");
  await page.getByRole("button", { name: "Создать заявку" }).click();
  await page.waitForURL(/\/admin\/zayavki\/[0-9a-f-]{36}\?created=1$/);
  await expect(page.getByText("Пётр Ручной").first()).toBeVisible();

  await page.getByLabel("Этап").selectOption("won");
  await page.getByLabel("Сумма по договору").fill("45 000");
  await page.getByLabel("Ответственный").fill("Иванова");
  await expect(page.getByText("Изменения сохранены.")).toBeVisible();
  await page.reload();
  await expect(page.getByText(/Сделка выиграна/).first()).toBeVisible();

  const { rows } = await db.query("SELECT field, new_value FROM request_history ORDER BY id");
  expect(rows.map((r) => r.field)).toEqual(expect.arrayContaining(["created", "stage", "assignee", "deal_amount"]));

  await page.goto("/admin/analitika");
  await expect(page.getByTestId("conversion-request_won")).toHaveText("100 %");
  await expect(page.locator('[data-testid^="conversion-"]')).toHaveCount(4);
  await expect(page.getByRole("heading", { name: "Воронка продаж" })).toHaveCount(0);
  await expect(page.getByTestId("conversion-request_paid")).toHaveText("0 %");
  const trend = page.getByRole("region", { name: "Динамика продаж" });
  await expect(trend.getByRole("button", { name: "Заявки", exact: true })).toHaveAttribute("aria-pressed", "true");
  await trend.getByRole("button", { name: "Выигранные сделки", exact: true }).click();
  await expect(trend.getByRole("button", { name: /выигранные сделки: 1/i })).toBeVisible();
  await trend.getByRole("button", { name: "Конверсия", exact: true }).click();
  await trend.getByRole("button", { name: /конверсия: 100 %/i }).click();
  await expect(trend.getByTestId("trend-selection")).toContainText("100 %");
  await page.setViewportSize({ width: 375, height: 800 });
  await noHorizontalOverflow(page);
  await page.getByRole("link", { name: "Неделя", exact: true }).click();
  await expect(page.getByTestId("weekly-contacts")).toBeVisible();
  await page.getByRole("link", { name: "За период", exact: true }).click();
  const currentMonth = currentPeriod();
  const monthPicker = page.getByRole("group", { name: "Выбор месяца" });
  await expect(page.locator('input[name="from"]')).toHaveValue(`${currentMonth}-01`);
  await monthPicker.getByRole("link", { name: "Предыдущий месяц" }).click();
  await expect(page.locator('input[name="from"]')).toHaveValue(`${shiftPeriod(currentMonth, -1)}-01`);
  await expect(page.getByTestId("analytics-empty")).toBeVisible();
  await monthPicker.getByRole("link", { name: "Текущий месяц" }).click();
  await expect(page.locator('input[name="from"]')).toHaveValue(`${currentMonth}-01`);
  await expect(page.getByTestId("metric-requests")).toHaveText("1");
  await expect(page.getByTestId("metric-won")).toHaveText("1");
  await expect(page.getByTestId("money-RUB")).toContainText("45");
  await page.getByRole("link", { name: "Воронка и конверсии" }).click();
  await expect(page.getByRole("heading", { name: "Воронка продаж" })).toBeVisible();
  await expect(page.getByTestId("funnel-won")).toContainText("100 %");
  await expect(page.getByRole("heading", { name: "Динамика продаж" })).toHaveCount(0);
  await expect(page.getByTestId("conversion-win_rate")).toHaveCount(0);
  const funnel = page.getByTestId("funnel-won").locator(".crm-plot-reveal");
  await expect(funnel).toHaveCSS("animation-name", "crm-funnel-reveal");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(funnel).toHaveCSS("animation-duration", "0s");
  await page.emulateMedia({ reducedMotion: "no-preference" });

  await page.getByRole("combobox", { name: "Канал", exact: true }).selectOption("site");
  await page.getByRole("button", { name: "Показать" }).click();
  await expect(page.getByTestId("analytics-empty")).toBeVisible();

  const csv = await page.request.get("/api/admin/analytics/export?kind=requests");
  expect(csv.status()).toBe(200);
  const text = await csv.text();
  expect(text).toContain("WhatsApp");
  expect(text).toContain("Иванова");
  expect(text).not.toContain("Пётр Ручной");
  expect(text).not.toContain("911");
  const summary = await (await page.request.get("/api/admin/analytics/export")).text();
  expect(summary).toContain("Воронка: Сделка выиграна");
});

test("заявка с сайта появляется в центре уведомлений; отметка о прочтении", async ({ page, baseURL }) => {
  await db.query("TRUNCATE notifications CASCADE");
  await page.goto(`${baseURL}/kontakty?usluga=ekspertnye-issledovaniya&utm_source=yandex&utm_medium=cpc`);
  await page.getByLabel("Как к вам обращаться").fill("Уведомляемый Клиент");
  await page.getByLabel("Телефон").fill("+7 999 111-22-33");
  await page.getByLabel("Опишите задачу").fill("Проверка уведомлений администратора");
  await page.getByLabel(/Даю согласие/).check();
  await page.waitForTimeout(3_200);
  await page.getByRole("button", { name: /Отправить/ }).first().click();
  await expect(page.getByText(/Заявка отправлена|принята/i).first()).toBeVisible();

  const { rows } = await db.query("SELECT attribution FROM requests WHERE name = 'Уведомляемый Клиент'");
  expect(rows[0].attribution).toMatchObject({ utm_source: "yandex", utm_medium: "cpc" });

  await login(page);
  await expect(page.getByRole("button", { name: /Уведомления: непрочитанных 1/ })).toBeVisible({ timeout: 25_000 });
  await page.goto("/admin/uvedomleniya");
  await expect(page.getByText(/Новая заявка/).first()).toBeVisible();
  await page.getByRole("navigation", { name: "Статус", exact: true }).getByRole("link", { name: "Непрочитанные", exact: true }).click();
  await page.getByLabel("Тип события").selectOption("request_site");
  await page.getByRole("button", { name: "Применить", exact: true }).click();
  await expect(page).toHaveURL(/[?&]type=request_site(?:&|$)/);
  await expect(page).toHaveURL(/[?&]status=unread(?:&|$)/);
  await expect(page.getByRole("list", { name: "Список уведомлений" })).toContainText("Новая заявка");
  await page.getByRole("button", { name: "Отметить все прочитанными" }).click();
  await expect(page.getByText("Уведомлений нет.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Уведомления", exact: true })).toBeVisible({ timeout: 25_000 });
  const unread = await db.query("SELECT count(*)::int AS n FROM notifications WHERE read_at IS NULL");
  expect(unread.rows[0].n).toBe(0);
});

test("система: состояние каналов, ручная проверка, фильтры журнала", async ({ page }) => {
  await login(page);
  const entry = "Контрольная ошибка Telegram для журнала";
  await db.query("INSERT INTO system_events (channel, operation, result, message) VALUES ('telegram', 'check', 'error', $1)", [entry]);

  await page.goto("/admin/sistema");
  const overview = page.getByRole("region", { name: "Состояние сервисов" });
  await expect(overview.getByRole("link", { name: /Авито/ })).toHaveAttribute("href", "#ch-avito");
  await overview.getByRole("link", { name: /Telegram/ }).click();
  await expect(page).toHaveURL(/#ch-telegram$/);
  await page.getByRole("button", { name: "Проверить подключение сейчас" }).click();
  await expect(page.getByText("Проверка выполнена, результаты обновлены.")).toBeVisible();

  await page.setViewportSize({ width: 360, height: 740 });
  await noHorizontalOverflow(page);
  await page.getByRole("link", { name: "Журнал ошибок" }).click();
  const search = page.getByRole("search");
  await search.getByRole("combobox", { name: "Канал", exact: true }).selectOption("telegram");
  await search.getByRole("combobox", { name: "Результат", exact: true }).selectOption("error");
  await search.getByLabel("Поиск по тексту").fill(entry);
  await search.getByRole("button", { name: "Показать" }).click();
  const journal = page.getByRole("region", { name: "Операции" });
  await expect(journal).toContainText("Найдено: 1");
  await expect(journal.getByRole("list", { name: "Записи журнала" })).toContainText(entry);
  await noHorizontalOverflow(page);
  await search.getByRole("link", { name: "Сбросить" }).click();
  await expect(page).toHaveURL(/\/admin\/sistema\/zhurnal$/);
  await expect(search.getByLabel("Поиск по тексту")).toHaveValue("");
});

test("Авито: карточка объявления, заявка из диалога, уведомление и статус подключения", async ({ page }) => {
  await login(page);
  const { rows } = await db.query(
    `INSERT INTO chat_clients (channel, avito_account_id, avito_thread_id, avito_contact_id, avito_listing_id, avito_listing_title,
       first_name, mode, needs_reply, last_message_at, last_message_preview, last_message_direction)
     VALUES ('avito', 'test-account', 'opaque-thread:42', '815', 'listing-7', 'Экспертиза ремонта', 'Анна', 'operator', true, now(), 'Нужно проверить ремонт', 'in') RETURNING id`,
  );
  const id = rows[0].id;
  await db.query(
    "INSERT INTO chat_messages (client_id, direction, author, kind, text, status) VALUES ($1, 'in', 'client', 'text', 'Нужно проверить ремонт', 'received')",
    [id],
  );
  await db.query(
    "INSERT INTO notifications (type, channel, title, link, dedupe_key) VALUES ('message', 'avito', 'Новое сообщение · Авито', $1, $2)",
    [`/admin/obrashcheniya/${id}?inbox=%3Fchannel%3Davito`, `e2e-avito:${id}`],
  );

  await page.goto("/admin/obrashcheniya");
  await page.getByRole("navigation", { name: "Фильтр по каналу" }).getByRole("link", { name: "Авито", exact: true }).click();
  await expect(page.getByText("Авито пока не подключено.")).toBeVisible();
  await page.getByRole("link", { name: /Анна.*Экспертиза ремонта/ }).click();
  const thread = page.getByRole("region", { name: "Переписка", exact: true });
  await expect(thread).toContainText("Нужно проверить ремонт");
  await expect(thread).toContainText("Экспертиза ремонта");
  await expect(thread.getByLabel("Ответ клиенту")).toHaveCount(0);
  await expect(thread).toContainText("Авито не подключено.");

  await page.getByText("Создать заявку из диалога", { exact: true }).click();
  await expect(page.getByLabel("Уточнение источника")).toHaveValue("Авито · Экспертиза ремонта");
  await page.getByLabel("Суть обращения").fill("Проверить качество ремонта квартиры");
  await page.getByRole("button", { name: "Создать заявку", exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/zayavki\/[^?]+\?created=1$/);
  const linked = await db.query("SELECT channel, source_note FROM requests WHERE chat_client_id = $1", [id]);
  expect(linked.rows).toEqual([{ channel: "avito", source_note: "Авито · Экспертиза ремонта" }]);

  await page.goto("/admin/uvedomleniya");
  await page.getByRole("link", { name: "Новое сообщение · Авито" }).click();
  await expect(thread).toContainText("Нужно проверить ремонт");
  await page.goto("/admin/sistema");
  await expect(page.getByRole("region", { name: "Авито", exact: true })).toContainText("Ожидает доступа к API сообщений");
});

test.describe("мобильная админка 360–390 px", () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });

  test("списки без горизонтальной прокрутки; ответ в чате — черновик сохраняется, отправка работает", async ({ page }) => {
    const { rows } = await db.query(
      "INSERT INTO chat_clients (channel, external_user_id, chat_id, first_name, status, needs_reply) VALUES ('telegram', 880001, 880001, 'Мобильный', 'open', true) RETURNING id",
    );
    const clientId = rows[0].id as string;
    await login(page);
    await noHorizontalOverflow(page);
    const menu = page.getByLabel("Меню CRM");
    const navigation = page.getByRole("navigation", { name: "Разделы панели" });
    await menu.click();
    await expect(navigation.getByRole("link", { name: "Заявки", exact: true })).toHaveAttribute("aria-current", "page");
    await navigation.getByRole("link", { name: "Обращения", exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/obrashcheniya$/);
    await expect(navigation).toBeHidden();
    await menu.click();
    await expect(navigation.getByRole("link", { name: "Обращения", exact: true })).toHaveAttribute("aria-current", "page");
    await page.keyboard.press("Escape");
    await expect(navigation).toBeHidden();
    await noHorizontalOverflow(page);
    for (const path of ["/admin/obrashcheniya", "/admin/analitika", "/admin/ispolniteli", "/admin/uvedomleniya", "/admin/uvedomleniya/nastroyki", "/admin/veb-chat", "/admin/sistema", "/admin/sistema/zhurnal", "/admin/zayavki/novaya", "/admin/statistika"]) {
      await page.goto(path);
      await noHorizontalOverflow(page);
    }

    await page.goto(`/admin/obrashcheniya/${clientId}`);
    await noHorizontalOverflow(page);
    const frame = page.getByRole("region", { name: "Переписка", exact: true });
    const details = page.getByRole("region", { name: "Управление диалогом" });
    const frameBox = (await frame.boundingBox())!;
    const detailsBox = (await details.boundingBox())!;
    expect(frameBox.y).toBeLessThan(detailsBox.y);
    expect(frameBox.width).toBeCloseTo(detailsBox.width, 0);
    expect(await frame.evaluate((element) => getComputedStyle(element).borderTopWidth)).toBe("1px");
    const field = frame.getByLabel("Ответ клиенту");
    await field.tap();
    await field.fill("Здравствуйте! Подготовим оценку.");
    await page.reload();
    await expect(page.getByLabel("Ответ клиенту")).toHaveValue("Здравствуйте! Подготовим оценку.");
    await expect(page.getByLabel("Ответ клиенту")).toBeInViewport();
    await page.getByRole("button", { name: /Отправить в Telegram/ }).click();
    await expect(page.getByLabel("Ответ клиенту")).toHaveValue("");
    await expect(page.getByText("Здравствуйте! Подготовим оценку.").first()).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Ответ клиенту")).toHaveValue("");
  });
});

test("неделя объединяет обращения, договоры и деньги по датам и ведёт к исходным записям", async ({ page }) => {
  await db.query(`INSERT INTO requests
    (name, phone_digits, message, consent_revision, submission_key, created_at, channel, stage, service, service_title, deal_amount, contract_date,
     payment_status, paid_amount, paid_at, direction_id)
    VALUES
    ('Клиент недели', '9111001100', 'Запрос', 'test', gen_random_uuid(), '2025-06-10T08:00:00Z', 'phone', 'won', 'sudebnaya-ekspertiza', 'Судебная экспертиза', 10000, '2025-06-13', 'paid', 7000, '2025-06-13', 'sud_ekspertiza'),
    ('Повторный контакт', '9111001100', 'Запрос', 'test', gen_random_uuid(), '2025-06-11T08:00:00Z', 'phone', 'request', '', '', NULL, NULL, 'none', NULL, NULL, NULL),
    ('Старая заявка', '9111002200', 'Запрос', 'test', gen_random_uuid(), '2025-05-05T08:00:00Z', 'site', 'won', 'sudebnaya-ekspertiza', 'Судебная экспертиза', 4000, '2025-06-12', 'paid', 3000, '2025-06-12', 'sud_ekspertiza'),
    ('Следующая неделя МСК', '9111003300', 'Запрос', 'test', gen_random_uuid(), '2025-06-15T21:00:00Z', 'site', 'request', '', '', NULL, NULL, 'none', NULL, NULL, NULL)`);
  const { rows: [chat] } = await db.query(`INSERT INTO chat_clients
    (channel, external_user_id, first_name, first_seen_at, qualified_at, needs_reply)
    VALUES ('telegram', 225555, 'Клиент чата', '2025-06-09T09:00:00Z', '2025-06-09T09:10:00Z', true) RETURNING id`);
  await db.query(`INSERT INTO chat_messages (client_id, direction, author, kind, text, status, created_at, sent_at)
    VALUES ($1, 'in', 'client', 'text', 'Вопрос', 'received', '2025-06-09T09:00:00Z', NULL),
           ($1, 'out', 'bot', 'text', 'Приветствие', 'sent', '2025-06-09T09:00:00Z', '2025-06-09T09:00:10Z'),
           ($1, 'out', 'operator', 'text', 'Ответ', 'sent', '2025-06-09T09:01:00Z', '2025-06-09T09:03:00Z')`, [chat.id]);
  await db.query(`INSERT INTO sales_plans (period, direction_id, revenue_plan) VALUES ('2025-06-01', 'sud_ekspertiza', 20000)`);
  await db.query(`INSERT INTO finance_expenses (id, paid_on, title, amount)
    VALUES (gen_random_uuid(), '2025-06-13', 'Поездка на объект', 2500)`);

  await login(page);
  await page.goto("/admin/analitika?week=2025-06-13");
  await expect(page.getByRole("link", { name: "Неделя", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("weekly-contacts")).toHaveText("2");
  await expect(page.getByTestId("weekly-qualified")).toHaveText("2");
  await expect(page.getByTestId("weekly-reply")).toHaveText("3 мин");
  await expect(page.getByTestId("weekly-contracts")).toHaveText("2");
  await expect(page.getByTestId("weekly-conversion")).toHaveText("50 %");
  await expect(page.getByTestId("weekly-payments")).toHaveText("10 000 ₽");
  await expect(page.getByText(/План месяца к 15.06 · 50 %/)).toBeVisible();
  await expect(page.getByText(/Маржа 7\s500/)).toBeVisible();

  await page.getByRole("link", { name: /^Поступления/ }).click();
  await expect(page.getByRole("link", { name: "Старая заявка" })).toHaveAttribute("href", /\/admin\/zayavki\//);
  await expect(page.getByRole("link", { name: "Открыть финансы" })).toHaveAttribute("href", /period=2025-06/);
  await page.getByRole("link", { name: "К показателям недели" }).click();
  await expect(page.getByTestId("weekly-contacts")).toHaveText("2");
  await page.getByRole("link", { name: "Следующая неделя" }).click();
  await expect(page.getByTestId("weekly-contacts")).toHaveText("1");
  await expect(page.getByTestId("weekly-contracts")).toHaveText("0");
});

test("справочник исполнителей: создание, поиск по телефону, правка, архив и возврат", async ({ page }) => {
  await login(page);
  await page.getByRole("link", { name: "Исполнители", exact: true }).click();
  await page.getByRole("link", { name: "Добавить исполнителя" }).click();
  await page.getByLabel("ФИО").fill("Анна Соколова");
  await page.getByLabel("Специализация").fill("Строительная экспертиза");
  await page.getByLabel("Город и регионы работы").fill("Тверь");
  await page.getByLabel("Телефон").fill("+7 (910) 555-11-22");
  await page.getByLabel("Электронная почта").fill("contractor@example.test");
  await page.getByLabel("Квалификация и опыт").fill("Обследование зданий");
  await page.getByLabel("Условия работы и ставки").fill("Стоимость по согласованию");
  await page.getByLabel("Внутренние заметки").fill("Договорились о звонке");
  await page.getByRole("button", { name: "Добавить исполнителя" }).click();
  await expect(page.getByRole("heading", { name: "Анна Соколова" })).toBeVisible();
  await expect(page.getByText("Договорились о звонке")).toBeVisible();
  await page.getByRole("link", { name: "К списку исполнителей" }).click();
  await page.getByRole("searchbox", { name: "Поиск исполнителей" }).fill("9105551122");
  await page.getByRole("button", { name: "Найти" }).click();
  const result = page.getByRole("link", { name: /Анна Соколова/ });
  await result.click();
  await page.getByRole("link", { name: "Редактировать" }).click();
  await expect(page.getByLabel("Город и регионы работы")).toHaveValue("Тверь");
  await page.getByLabel("Город и регионы работы").fill("Москва и область");
  await expect(page.getByText("Изменения сохранены.", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "К карточке исполнителя" }).click();
  await expect(page.getByText("Москва и область")).toBeVisible();

  await page.getByRole("button", { name: "В архив", exact: true }).click();
  await expect(page.getByText("В архиве", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "К списку исполнителей" }).click();
  await expect(page.getByRole("link", { name: "Архив", exact: true })).toHaveAttribute("aria-current", "page");
  await result.click();
  await page.getByRole("button", { name: "Вернуть из архива" }).click();
  await expect(page.getByRole("button", { name: "В архив", exact: true })).toBeVisible();
  await page.setViewportSize({ width: 360, height: 740 });
  await noHorizontalOverflow(page);
});


test("в настройках можно привязать MAX и отправить контрольное уведомление", async ({ page, request }) => {
  await login(page);
  await page.goto("/admin/uvedomleniya/nastroyki");
  await page.getByRole("button", { name: "Подключить MAX" }).click();
  const href = await page.getByTestId("max-link").getAttribute("href");
  expect(href).toMatch(/^https:\/\/max\.ru\//);
  const code = new URL(href!).searchParams.get("start");
  expect(code).toMatch(/^admin_[a-f0-9]{32}$/);

  const response = await request.post("/api/max/webhook", {
    headers: { "x-max-bot-api-secret": E2E_MAX_SECRET },
    data: { update_type: "bot_started", timestamp: Date.now(), payload: code, chat_id: 998820, user: { user_id: 998821, first_name: "Владелец MAX" } },
  });
  expect(response.status()).toBe(200);
  await expect.poll(async () => (await db.query(
    "SELECT account FROM notification_recipients WHERE transport='max' AND chat_id=998821",
  )).rows).toEqual([{ account: "primary" }]);
  await page.reload();
  await expect(page.getByText("MAX · сводка подключена", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Отправить тестовое уведомление" }).click();
  await expect(page.getByText(/доставлено сейчас: 1/)).toBeVisible();
  expect((await db.query(
    "SELECT status FROM notification_deliveries WHERE transport='max' AND target_id=(SELECT id FROM notification_recipients WHERE transport='max' AND chat_id=998821)",
  )).rows).toEqual([{ status: "sent" }]);
});
