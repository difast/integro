import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import JSZip from "jszip";
import { Client } from "pg";
import { getServiceCatalog } from "../../src/config/service-details";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
test.skip(!DATABASE_URL, "TEST_DATABASE_URL is not set");

const db = new Client({ connectionString: DATABASE_URL });

test.beforeAll(async () => {
  await db.connect();
});
test.afterAll(async () => {
  await db.end();
});
test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => localStorage.setItem("integro-cookie-notice", "accepted-v1"));
});

async function answer(page: Page, label: string) {
  await page.getByLabel(label, { exact: true }).check();
  await page.getByRole("button", { name: /Далее|Показать результат/ }).click();
}

test("помощник: результат, переход к заявке и контекст в сохранённой заявке", async ({ page }) => {
  await page.goto("/kakoy-dokument-nuzhen");
  await expect(page.getByRole("heading", { level: 1, name: "Какой документ мне нужен?" })).toBeVisible();
  await expect(page.getByText("Вопрос 1 из 4")).toBeVisible();
  await expect(page.getByRole("button", { name: "Далее" })).toBeDisabled();

  await answer(page, "Обосновать стоимость недвижимости или строительных работ");
  await answer(page, "Судебного дела пока нет");
  // Назад и смена ответа
  await page.getByRole("button", { name: "Назад" }).click();
  await expect(page.getByLabel("Судебного дела пока нет")).toBeChecked();
  await page.getByRole("button", { name: "Далее" }).click();
  await answer(page, "Я сам или моя организация");
  // Последний вопрос подстроен под цель «стоимость»: варианта «залив» нет.
  await expect(page.getByLabel("Ущерб от залива или другого повреждения")).toHaveCount(0);
  await answer(page, "Квартира или другая недвижимость");

  await expect(page.getByRole("heading", { level: 2, name: /Вероятно, подойдёт: заключение специалиста/ })).toBeVisible();
  await expect(page.getByText("не юридическое заключение")).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: "Экспертные исследования", exact: true })).toHaveAttribute("href", "/uslugi/ekspertnye-issledovaniya");

  // «Перейти к заявке» открывает всплывающую форму с предвыбранным направлением.
  await page.getByRole("link", { name: "Перейти к заявке" }).click();
  const dialog = page.getByRole("dialog", { name: "Оставить заявку" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Направление")).toHaveValue("ekspertnye-issledovaniya");
  await expect(dialog.getByLabel("Опишите задачу")).toHaveValue("");
  await expect(page).toHaveURL(/\/kakoy-dokument-nuzhen$/);

  const name = `Помощник ${Date.now()}`;
  await dialog.getByLabel("Как к вам обращаться").fill(name);
  await dialog.getByLabel("Телефон").fill("+7 900 111-22-33");
  await dialog.getByLabel("Эл. почта").fill("helper@example.ru");
  await dialog.getByLabel("Опишите задачу").fill("Обоснование стоимости строительных работ");
  await dialog.getByRole("checkbox").check();
  await page.waitForTimeout(3_200);
  await dialog.getByRole("button", { name: "Отправить заявку" }).click();
  await expect(page.getByRole("heading", { name: "Заявка отправлена" })).toBeVisible();

  const { rows } = await db.query("SELECT service, message, context, source_page FROM requests WHERE name = $1", [name]);
  expect(rows).toHaveLength(1);
  expect(rows[0].service).toBe("ekspertnye-issledovaniya");
  expect(rows[0].message).toBe("Обоснование стоимости строительных работ");
  expect(rows[0].context).toBe(
    "Всплывающая форма; Помощник «Какой документ мне нужен?»: заключение специалиста (квартира или другая недвижимость); Страница услуги: Экспертные исследования",
  );
  expect(rows[0].source_page).toMatch(/^\/kakoy-dokument-nuzhen\?/);
});

test("всплывающая форма: помещается в экран, закрывается, проверяет поля без запроса на сервер", async ({ page }) => {
  for (const size of [
    { width: 360, height: 640 },
    { width: 1280, height: 720 },
  ]) {
    await page.setViewportSize(size);
    await page.goto("/uslugi/stroitelno-tehnicheskaya-ekspertiza");
    const posts: string[] = [];
    const onRequest = (request: { method: () => string; url: () => string }) => {
      if (request.method() === "POST") posts.push(request.url());
    };
    page.on("request", onRequest);

    await page.getByRole("main").getByRole("link", { name: "Оставить заявку" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Оставить заявку" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("Как к вам обращаться")).toBeFocused();
    await expect(dialog.getByLabel("Направление")).toHaveValue("sudebnaya-ekspertiza");

    // Даже со всеми ошибками окно помещается в экран без прокрутки.
    await dialog.getByRole("button", { name: "Отправить заявку" }).click();
    await expect(dialog.getByText("Укажите, как к вам обращаться")).toBeVisible();
    const fits = await dialog.evaluate((el) => el.scrollHeight <= el.clientHeight && el.getBoundingClientRect().bottom <= innerHeight);
    expect(fits).toBe(true);
    await page.waitForTimeout(300);
    expect(posts).toEqual([]);
    page.off("request", onRequest);

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  }

  // Мобильное меню: кнопка открывает окно и закрывает меню.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Открыть меню" }).click();
  await page.getByRole("link", { name: "Оставить заявку", exact: true }).filter({ visible: true }).first().click();
  await expect(page.getByRole("dialog", { name: "Оставить заявку" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Мобильная навигация" })).toBeHidden();

  // На странице «Контакты» кнопка в шапке ведёт к форме на странице, окно не открывается.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/kontakty");
  await page.getByRole("banner").getByRole("link", { name: "Оставить заявку" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page).toHaveURL(/#zayavka$/);
});

test("помощник: управление с клавиатуры, консультация при противоречии, пройти заново", async ({ page }) => {
  await page.goto("/kakoy-dokument-nuzhen");
  const radio = page.getByLabel("Обосновать стоимость недвижимости или строительных работ");
  await radio.focus();
  await page.keyboard.press("Space");
  await expect(radio).toBeChecked();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Вопрос 2 из 4")).toBeVisible();
  // Фокус переходит на заголовок нового вопроса.
  await expect(page.getByRole("heading", { level: 2, name: "Есть ли уже судебное дело?" })).toBeFocused();

  await answer(page, "Судебного дела пока нет");
  await answer(page, "Суд — документ нужен в рамках судебного дела");
  await answer(page, "Квартира или другая недвижимость");
  await expect(page.getByRole("heading", { level: 2, name: "Нужна консультация" })).toBeVisible();
  await expect(page.getByText(/судебного дела пока нет/).first()).toBeVisible();

  await page.getByRole("button", { name: "Пройти заново" }).click();
  await expect(page.getByText("Вопрос 1 из 4")).toBeVisible();
  await expect(page.getByLabel("Обосновать стоимость недвижимости или строительных работ")).not.toBeChecked();
});

test("форма: ошибки проверяются в браузере, без запроса на сервер и без потери данных", async ({ page }) => {
  await page.goto("/kontakty");
  const posts: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST") posts.push(request.url());
  });

  await page.getByLabel("Как к вам обращаться").fill("Тест Клиентской Проверки");
  await page.getByLabel("Телефон").fill("+7 999 abc 12 34 567");
  await page.getByLabel("Опишите задачу").fill("коротко");
  await page.getByRole("button", { name: "Отправить заявку" }).click();

  await expect(page.getByRole("alert").filter({ hasText: "Проверьте заполнение формы." })).toBeVisible();
  await expect(page.getByText("Проверьте номер телефона")).toBeVisible();
  await expect(page.getByLabel("Опишите задачу")).not.toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText("Необходимо согласие на обработку персональных данных")).toBeVisible();
  await expect(page.getByLabel("Телефон")).toBeFocused();
  await expect(page.getByLabel("Как к вам обращаться")).toHaveValue("Тест Клиентской Проверки");
  await page.waitForTimeout(500);
  expect(posts).toEqual([]);

  const { rows } = await db.query("SELECT count(*)::int AS n FROM requests WHERE name = $1", ["Тест Клиентской Проверки"]);
  expect(rows[0].n).toBe(0);

  // Ссылки на документы о персональных данных работают.
  for (const link of await page.getByRole("link", { name: /политике обработки персональных данных/ }).all()) {
    const href = await link.getAttribute("href");
    expect((await page.request.get(href!)).status()).toBe(200);
  }
});

test("шаблон ходатайства: свой кодекс для каждого вида производства, копирование и скачивание", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/dlya-yuristov");
  const preview = page.getByTestId("petition-text");

  await expect(preview).toContainText("статьёй 79 Гражданского процессуального кодекса");
  await expect(preview).not.toContainText("АПК");

  await page.getByLabel("Арбитражное судопроизводство").check();
  await expect(preview).toContainText("статьёй 82 Арбитражного процессуального кодекса");
  await expect(preview).toContainText("статья 108 АПК РФ");
  await expect(preview).not.toContainText("ГПК");
  await expect(page.getByText(/депозитный счёт арбитражного суда лицом, заявившим ходатайство/)).toBeVisible();

  await page.getByLabel("Административное судопроизводство").check();
  await expect(preview).toContainText("статьёй 77 Кодекса административного судопроизводства");
  await expect(preview).not.toContainText("АПК");
  await page.getByLabel("Процессуальный статус").selectOption("административный истец");

  await page.getByRole("textbox", { name: "Наименование суда" }).fill("Московский городской суд");
  await page.getByRole("textbox", { name: "Вопросы эксперту" }).fill("Какова стоимость объекта?\nКакие дефекты имеются?");
  await expect(preview).toContainText("В Московский городской суд");
  await expect(preview).toContainText("1. Какова стоимость объекта?");
  await expect(preview).toContainText("2. Какие дефекты имеются?");

  await page.getByRole("button", { name: "Копировать" }).click();
  await expect(page.getByRole("status").filter({ hasText: "скопирован" })).toBeVisible();
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  expect(clip).toContain("В Московский городской суд");

  // Предпросмотр в новой вкладке: шапка справа, заголовок по центру.
  const [tab] = await Promise.all([context.waitForEvent("page"), page.getByRole("button", { name: "Предпросмотр" }).click()]);
  await tab.waitForLoadState();
  await expect(tab.locator(".addressee")).toContainText("В Московский городской суд");
  await expect(tab.locator(".title")).toHaveCSS("text-align", "center");
  expect(await tab.locator(".addressee").evaluate((el) => el.getBoundingClientRect().left > innerWidth / 3)).toBe(true);
  await tab.close();

  // Файл Word: правильная раскладка внутри document.xml.
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Скачать Word" }).click()]);
  expect(download.suggestedFilename()).toBe("hodataystvo-o-naznachenii-ekspertizy.docx");
  const zip = await JSZip.loadAsync(readFileSync((await download.path())!));
  const xml = await zip.file("word/document.xml")!.async("string");
  expect(xml).toContain("Московский городской суд");
  expect(xml).toContain("административный истец");
  expect(xml).toMatch(/<w:jc w:val="center"\/>/);
  expect(xml).toMatch(/<w:jc w:val="both"\/>/);
  expect(xml).toMatch(/<w:ind w:left="\d{4}"\/>/);
  expect(xml).toMatch(/<w:tab w:val="right"/);
  expect(await zip.file("word/styles.xml")!.async("string")).toContain("Times New Roman");

  // Печать вызывает системный диалог; проверяем, что кнопка вызывает window.print.
  await page.evaluate(() => {
    (window as unknown as { printed: boolean }).printed = false;
    window.print = () => {
      (window as unknown as { printed: boolean }).printed = true;
    };
  });
  await page.getByRole("button", { name: "Печать" }).click();
  expect(await page.evaluate(() => (window as unknown as { printed: boolean }).printed)).toBe(true);

  // Введённые данные не отправляются на сервер.
  const { rows } = await db.query("SELECT count(*)::int AS n FROM requests WHERE message LIKE '%Московский городской суд%'");
  expect(rows[0].n).toBe(0);
});

test("SEO-страницы: один H1, уникальные title и description, canonical, ссылка на заявку", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 360, height: 740 });
  const slugs = getServiceCatalog().flatMap((service) => service.catalog.map((item) => item.pageSlug));
  const titles = new Set<string>();
  const descriptions = new Set<string>();
  for (const slug of slugs) {
    const response = await page.goto(`/uslugi/${slug}`);
    expect(response?.status()).toBe(200);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(361);
    await expect(page.locator("h1")).toHaveCount(1);
    titles.add(await page.title());
    descriptions.add((await page.locator('meta[name="description"]').getAttribute("content"))!);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", `https://intsoftholding.ru/uslugi/${slug}`);
    await expect(page.getByRole("navigation", { name: "Навигационная цепочка" }).getByRole("link", { name: "Услуги" })).toBeVisible();
    await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(1);
    await expect(page.getByRole("main").getByRole("link", { name: "Оставить заявку" }).first()).toHaveAttribute("href", `/kontakty?usluga=${slug}#zayavka`);
  }
  expect(titles.size).toBe(slugs.length);
  expect(descriptions.size).toBe(slugs.length);

  await page.goto("/kontakty?usluga=stroitelno-tehnicheskaya-ekspertiza");
  await expect(page.getByLabel("Направление")).toHaveValue("sudebnaya-ekspertiza");

  await page.goto("/uslugi/ekspertiza-remonta-kvartiry");
  await page.getByRole("main").getByRole("link", { name: "Оставить заявку" }).first().click();
  await expect(page.getByRole("dialog").getByLabel("Направление")).toHaveValue("ekspertnye-issledovaniya");

  const sitemap = await (await page.request.get("/sitemap.xml")).text();
  for (const slug of slugs) expect(sitemap).toContain(`/uslugi/${slug}</loc>`);
  expect(sitemap).not.toMatch(/\/uslugi\/ocenka/);
  expect(sitemap).toContain("/dlya-yuristov</loc>");
  expect(sitemap).toContain("/kakoy-dokument-nuzhen</loc>");
});


test("каталог и форма показывают два направления, старые адреса перенаправляются", async ({ page }) => {
  await page.goto("/uslugi");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: "Судебная экспертиза", exact: true })).toBeVisible();
  await expect(main.getByRole("heading", { name: "Экспертные исследования", exact: true })).toBeVisible();
  await expect(main.getByText("Оценочная деятельность", { exact: true })).toHaveCount(0);

  const retiredServices = {
    ocenka: "/uslugi",
    "ocenka-kvartiry": "/uslugi/sudebnaya-ekspertiza",
    "ocenka-biznesa": "/uslugi",
    "ocenka-avtomobilya": "/uslugi",
    "ocenka-ushcherba-ot-zaliva": "/uslugi/stroitelno-tehnicheskaya-ekspertiza",
  };
  for (const [slug, destination] of Object.entries(retiredServices)) {
    const response = await page.request.get(`/uslugi/${slug}`, { maxRedirects: 0 });
    expect(response.status()).toBe(308);
    expect(response.headers().location).toBe(destination);
  }

  await page.goto("/kontakty");
  const options = await page.getByLabel("Направление").locator("option").evaluateAll((items) =>
    items.map((item) => (item as HTMLOptionElement).value).filter(Boolean),
  );
  expect(options).toEqual(["sudebnaya-ekspertiza", "ekspertnye-issledovaniya"]);
});

test("старый параметр услуги исчезает из адреса и сохраняет прочие параметры", async ({ page }) => {
  await page.goto("/kontakty?usluga=ocenka#zayavka");
  await expect(page).toHaveURL(/\/kontakty#zayavka$/);
  await expect(page.getByLabel("Направление")).toHaveValue("");

  await page.goto("/kontakty?usluga=ocenka-kvartiry&utm_source=yandex&usluga=sudebnaya-ekspertiza#zayavka");
  const redirected = new URL(page.url());
  expect(redirected.pathname + redirected.hash).toBe("/kontakty#zayavka");
  expect(redirected.searchParams.getAll("usluga")).toEqual(["sudebnaya-ekspertiza"]);
  expect(redirected.searchParams.get("utm_source")).toBe("yandex");
  await expect(page.getByLabel("Направление")).toHaveValue("sudebnaya-ekspertiza");

  await page.goto("/uslugi/stroitelno-tehnicheskaya-ekspertiza");
  await expect(page.locator('[id*="ocenka"]')).toHaveCount(0);
});

test("переходы к двум категориям услуг из шапки и заголовков каталога", async ({ page }) => {
  const categories = getServiceCatalog();
  await page.setViewportSize({ width: 1024, height: 800 });
  await page.goto("/kontakty");
  const desktopNav = page.getByRole("navigation", { name: "Основная навигация" });
  await expect(desktopNav.getByRole("link", { name: "Услуги", exact: true })).toHaveAttribute("href", "/uslugi");
  await desktopNav.getByLabel("Категории услуг", { exact: true }).click();
  for (const category of categories) {
    await expect(desktopNav.getByRole("link", { name: category.title, exact: true })).toHaveAttribute("href", `/uslugi/${category.slug}`);
  }
  await desktopNav.getByRole("link", { name: "Судебная экспертиза", exact: true }).focus();
  await page.keyboard.press("Escape");
  await expect(desktopNav.getByRole("link", { name: "Судебная экспертиза", exact: true })).toBeHidden();
  await expect(desktopNav.getByLabel("Категории услуг", { exact: true })).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1025);

  await page.setViewportSize({ width: 360, height: 740 });
  await page.getByRole("button", { name: "Открыть меню" }).click();
  const mobileNav = page.getByRole("navigation", { name: "Мобильная навигация" });
  for (const category of categories) {
    await expect(mobileNav.getByRole("link", { name: category.title, exact: true })).toHaveAttribute("href", `/uslugi/${category.slug}`);
  }
  await mobileNav.getByRole("link", { name: "Экспертные исследования", exact: true }).click();
  await expect(page).toHaveURL(/\/uslugi\/ekspertnye-issledovaniya$/);
  await expect(mobileNav).toBeHidden();

  for (const path of ["/", "/uslugi"]) {
    await page.goto(path);
    for (const category of categories) {
      const heading = page.getByRole("heading", { level: 3, name: category.title, exact: true });
      await expect(heading.getByRole("link")).toHaveAttribute("href", `/uslugi/${category.slug}`);
    }
  }
});

test("каталог услуг: две колонки, выбор аудитории и мобильная навигация", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/uslugi?dlya=sud");
  const desktopNav = page.getByRole("navigation", { name: "Основная навигация" });
  expect((await desktopNav.getByRole("link").allTextContents()).slice(0, 2)).toEqual(["О компании", "Услуги"]);

  const catalog = page.getByRole("region", { name: "Каталог услуг" });
  const court = catalog.getByRole("article").filter({ has: page.getByRole("heading", { name: "Судебная экспертиза", exact: true }) });
  const research = catalog.getByRole("article").filter({ has: page.getByRole("heading", { name: "Экспертные исследования", exact: true }) });
  await expect(catalog.getByRole("button", { name: "Судам и сторонам процесса" })).toHaveAttribute("aria-pressed", "true");
  await expect(court.getByRole("heading", { level: 4 })).toHaveCount(5);
  await expect(research.getByRole("heading", { level: 4 })).toHaveCount(9);
  const subcategories = await catalog.getByRole("heading", { level: 4 }).allTextContents();
  const serviceLinks = getServiceCatalog().flatMap((service) => service.catalog.map((item) => `/uslugi/${item.pageSlug}`));
  expect(await catalog.locator("h4 a").evaluateAll((links) => links.map((link) => link.getAttribute("href")))).toEqual(serviceLinks);
  const commonTasks = page.getByRole("region", { name: "Частые задачи" });
  const taskLinks = await commonTasks.getByRole("link").evaluateAll((links) => links.map((link) => link.getAttribute("href")));
  expect(taskLinks).toEqual([
    "/uslugi/ekspertiza-remonta-kvartiry",
    "/uslugi/dosudebnaya-pretenziya",
    "/uslugi/obsledovanie-konstruktsiy",
    "/uslugi/proverka-smet",
  ]);
  await expect(catalog.locator("li:has(> h4) > p")).toHaveCount(0);
  expect(subcategories.join(" ")).not.toMatch(/геодези|геотехническ|ультразвуков|аварийност/i);
  await expect(court.getByText("Подходит выбранной аудитории")).toBeVisible();
  await expect(research.getByText("Подходит выбранной аудитории")).toHaveCount(0);
  expect((await court.boundingBox())!.x).toBeLessThan((await research.boundingBox())!.x);
  await expect(catalog.getByText("Определение суда о назначении экспертизы")).toBeVisible();
  await expect(catalog.getByText("Заключение эксперта", { exact: true })).toBeVisible();
  await catalog.getByRole("button", { name: "Все услуги", exact: true }).click();
  await expect(page).toHaveURL(/\/uslugi$/);
  await expect(catalog.getByText("Заключение специалиста", { exact: true })).toBeVisible();
  await page.goBack();
  await expect(catalog.getByRole("button", { name: "Судам и сторонам процесса" })).toHaveAttribute("aria-pressed", "true");

  await page.setViewportSize({ width: 360, height: 740 });
  const menuButton = page.getByRole("button", { name: "Открыть меню" });
  expect(await menuButton.evaluate((button) => button.getBoundingClientRect().right)).toBeLessThanOrEqual(360);
  await menuButton.click();
  const mobileNav = page.getByRole("navigation", { name: "Мобильная навигация" });
  expect((await mobileNav.getByRole("link").allTextContents()).slice(0, 3)).toEqual(["Главная", "О компании", "Услуги"]);
  await page.getByRole("button", { name: "Закрыть меню" }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(361);
  const mobileFilter = catalog.getByRole("combobox", { name: "Кому подходит услуга" });
  await expect(mobileFilter).toHaveValue("sud");
  await mobileFilter.selectOption("chastnym");
  await expect(research.getByText("Подходит выбранной аудитории")).toBeVisible();
  await expect(catalog.getByRole("heading", { level: 4 })).toHaveCount(14);
  expect((await court.boundingBox())!.x).toBe((await research.boundingBox())!.x);
  await mobileFilter.selectOption("all");
  await catalog.getByRole("link", { name: "Подробнее: Судебная экспертиза" }).click();
  await expect(page).toHaveURL(/\/uslugi\/sudebnaya-ekspertiza$/);

  await page.goto("/");
  const homeCatalog = page.getByRole("region", { name: "Услуги", exact: true });
  expect(await homeCatalog.getByRole("heading", { level: 4 }).allTextContents()).toEqual(subcategories);
  expect(await homeCatalog.locator("h4 a").evaluateAll((links) => links.map((link) => link.getAttribute("href")))).toEqual(serviceLinks);
  await expect(homeCatalog.locator("li:has(> h4) > p")).toHaveCount(0);
  const homeTasks = homeCatalog.getByRole("region", { name: "Частые задачи" });
  expect(await homeTasks.getByRole("link").evaluateAll((links) => links.map((link) => link.getAttribute("href")))).toEqual(taskLinks);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(361);
  await page.setViewportSize({ width: 1280, height: 800 });
  const homeCards = homeCatalog.getByRole("article");
  expect((await homeCards.first().boundingBox())!.x).toBeLessThan((await homeCards.last().boundingBox())!.x);
  await homeCatalog.getByRole("link", { name: "Перейти в каталог" }).click();
  await expect(page).toHaveURL(/\/uslugi#napravleniya$/);
});

test("уведомление о cookie появляется слева при первом посещении", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 } });
  try {
    const page = await context.newPage();
    await page.goto("/");
    const notice = page.getByRole("region", { name: "Уведомление о файлах cookie" });
    await expect(notice).toBeVisible();
    expect((await notice.boundingBox())!.x).toBeLessThan(32);
    await page.setViewportSize({ width: 360, height: 740 });
    const mobile = (await notice.boundingBox())!;
    expect(mobile.x).toBeLessThan(20);
    expect(mobile.x + mobile.width).toBeLessThanOrEqual(360);
    await notice.getByRole("button", { name: "Понятно" }).click();
    await page.reload();
    await expect(notice).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("страницы услуг: переходы к материалам и вопросам не скрываются под мобильным меню", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  for (const slug of ["sudebnaya-ekspertiza", "ekspertnye-issledovaniya", "stroitelno-tehnicheskaya-ekspertiza"]) {
    await page.goto(`/uslugi/${slug}`);
    const sections = page.getByRole("navigation", { name: "На этой странице" });
    await sections.getByRole("link", { name: "Что подготовить" }).click();
    await expect(page).toHaveURL(/#dokumenty$/);
    await expect(page.locator("#dokumenty")).toBeFocused();
    expect(await page.locator("#dokumenty").evaluate((element) => element.getBoundingClientRect().top)).toBeGreaterThanOrEqual(64);
    await sections.getByRole("link", { name: "Частые вопросы" }).click();
    await expect(page).toHaveURL(/#faq$/);
    const question = page.locator("#faq summary").first();
    await question.click();
    await expect(question.locator("..")).toHaveAttribute("open", "");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(361);
  }
});
