import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** Маркетинговые ссылки в PostgreSQL. Нужна отдельная тестовая база TEST_DATABASE_URL. */
const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

type Db = typeof import("@/lib/db");
type Repo = typeof import("@/lib/marketing/repository");
type Requests = typeof import("@/lib/requests/repository");
let db: Db;
let repo: Repo;
let requests: Requests;
let ads: typeof import("@/lib/marketing/campaign-repository");

suite("marketing links database", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    db = await import("@/lib/db");
    repo = await import("@/lib/marketing/repository");
    ads = await import("@/lib/marketing/campaign-repository");
    requests = await import("@/lib/requests/repository");
    await db.ensureSchema();
  });

  beforeEach(async () => {
    await db.query("TRUNCATE requests CASCADE");
    await db.query("TRUNCATE ad_campaigns CASCADE");
    await db.query("DELETE FROM marketing_link_clicks");
    await db.query("DELETE FROM marketing_links");
    await db.query(`INSERT INTO marketing_links (slug, title, owner_label, utm_source, utm_medium, utm_campaign) VALUES
      ('threads-vera', 'Threads — Вера (HR)', 'Вера, HR', 'threads', 'social', 'threads'),
      ('threads', 'Threads — владелец', 'Владелец', 'threads', 'social', 'threads')`);
  });

  afterAll(async () => {
    await db?.closePool();
  });

  const request = (attribution: Record<string, string> | null, stage?: string) =>
    requests
      .createRequest({
        submissionKey: randomUUID(),
        name: "Клиент",
        phone: "+7 999 000-00-00",
        email: "",
        service: "",
        serviceTitle: "Не выбрано",
        message: "Нужна консультация по оценке",
        sourcePage: "/kontakty",
        context: null,
        consentRevision: "22.10.2026",
        attribution,
      })
      .then(async ({ id }) => {
        if (stage) await db.query("UPDATE requests SET stage = $2, payment_status = 'paid', paid_amount = 15000 WHERE id = $1", [id, stage]);
        return id;
      });

  it("разовая очистка удаляет маркетинг; заявки и обычные расходы остаются", async () => {
    const lead = await request({ utm_source: "threads", utm_content: "threads" }, "won");
    const finance = await import("@/lib/sales-plan/expenses");
    const manual = randomUUID();
    await finance.saveExpense({ id: manual, date: "2026-12-20", title: "Выезд", amount: "120.50", version: 0 });
    const campaign = randomUUID();
    await ads.saveCampaign(campaign, null, {
      title: "Кампания", platform: "avito", status: "active", service: "",
      starts_on: "2026-12-01", ends_on: null, placement: "", publication_url: null, published_on: null,
    }, "/");
    const expense = randomUUID();
    await ads.setCampaignBudget(campaign, "2026-12", "100");
    await ads.saveAdExpense(expense, campaign, null, "2026-12", "2026-12-20", "30", "");
    await ads.setRequestCampaign(lead, campaign, "call");
    const link = (await repo.getActiveLinkBySlug("threads"))!;
    await repo.recordLinkClick(link.id);
    try {
      await db.query("DELETE FROM schema_migrations WHERE id = '021_reset_marketing'");
      await db.closePool();
      await db.ensureSchema();
      expect(await repo.listLinkStats(null)).toHaveLength(0);
      expect(await repo.clicksByDay(null)).toHaveLength(0);
      expect(await ads.listCampaigns()).toHaveLength(0);
      expect(await ads.listAdExpenses("2026-12", true)).toHaveLength(0);
      expect(await ads.requestCampaignSource(lead)).toMatchObject({ selected: "auto", campaign_id: null });
      expect(await finance.listExpenses("2026-12", 1)).toEqual([expect.objectContaining({ id: manual })]);
      expect(await db.query("SELECT stage FROM requests WHERE id = $1", [lead])).toEqual([{ stage: "won" }]);

      await repo.createMarketingLink(link);
      await db.closePool();
      await db.ensureSchema();
      expect(await repo.listLinkStats(null)).toEqual([expect.objectContaining({ slug: "threads", clicks: 0, requests: 0 })]);
    } finally {
      await finance.deleteExpense(manual, 1);
    }
  });

  it("считает переходы и заявки отдельно по каждой ссылке", async () => {
    const vera = (await repo.getActiveLinkBySlug("threads-vera"))!;
    const owner = (await repo.getActiveLinkBySlug("threads"))!;
    for (let i = 0; i < 3; i++) await repo.recordLinkClick(vera.id);
    await repo.recordLinkClick(owner.id);
    await request({ utm_source: "threads", utm_medium: "social", utm_content: "threads-vera" }, "won");
    await request({ utm_source: "threads", utm_content: "threads" });
    await request({ utm_source: "vk", utm_content: "threads" }); // другая площадка — не считается
    await request(null);

    const stats = await repo.listLinkStats(30);
    const bySlug = Object.fromEntries(stats.map((s) => [s.slug, s]));
    expect(bySlug["threads-vera"]).toMatchObject({ clicks: 3, requests: 1, won: 1, paid: 15000 });
    expect(bySlug["threads"]).toMatchObject({ clicks: 1, requests: 1, won: 0, paid: 0 });
    const days = await repo.clicksByDay(30);
    expect(days.reduce((sum, d) => sum + d.count, 0)).toBe(4);
  });

  it("новая ссылка с повторяющимся именем не создаётся; отключённая не находится", async () => {
    const link = { slug: "vk-vera", title: "VK — Вера", ownerLabel: "Вера", targetPath: "/", utmSource: "vk", utmMedium: "social", utmCampaign: "" };
    expect(await repo.createMarketingLink(link)).toBe("created");
    expect(await repo.createMarketingLink(link)).toBe("duplicate");
    const created = (await repo.getActiveLinkBySlug("vk-vera"))!;
    expect(await repo.setMarketingLinkActive(created.id, false)).toBe(true);
    expect(await repo.getActiveLinkBySlug("vk-vera")).toBeNull();
  });
  it("сохраняет кампании и расходы без дублей и разделяет месяц размещения и платежа", async () => {
    const id = randomUUID();
    const campaign = {
      title: "Тестовая кампания", platform: "yandex_business", status: "active", service: "",
      starts_on: "2026-12-01", ends_on: "2027-02-01", placement: "", publication_url: null, published_on: null,
    } as const;
    await Promise.all([ads.saveCampaign(id,null,campaign,"/"),ads.saveCampaign(id,null,campaign,"/")]);
    const [saved] = await ads.listCampaigns();
    expect(saved?.id).toBe(id);
    expect(await ads.listCampaigns()).toHaveLength(1);
    await ads.setCampaignBudget(id,"2027-01","8000");
    const expense = randomUUID();
    await ads.saveAdExpense(expense,id,null,"2027-01","2026-12-20","3500","Часть подписки");
    await ads.saveAdExpense(expense,id,null,"2027-01","2026-12-20","3500","Часть подписки");
    expect(await ads.listAdExpenses("2027-01")).toHaveLength(1);
    expect((await ads.campaignMetrics("2027-01")).get(id)).toMatchObject({ plan:8000,spend:3500,cash:null });
    expect((await ads.campaignMetrics("2026-12")).get(id)).toMatchObject({ plan:null,spend:null,cash:3500 });

    const finance = await import("@/lib/sales-plan/expenses");
    const analytics = await import("@/lib/analytics/weekly-repository");
    const week = { from: "2026-12-14", to: "2026-12-20" };
    const manual = randomUUID();
    try {
      await finance.saveExpense({ id: manual, date: "2026-12-20", title: "Выезд", amount: "120.50", version: 0 });
      expect(await finance.getExpenseMonths("2026-12", "2027-01")).toEqual({
        "2026-12": { total: 3620.5, marketing: 3500, count: 2 },
      });
      expect(await finance.listExpenses("2026-12", 1)).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: expense, date: "2026-12-20", amount: "3500.00", campaignId: id }),
        expect.objectContaining({ id: manual, date: "2026-12-20", amount: "120.50", campaignId: null }),
      ]));
      expect((await analytics.weeklyReport(week)).expenses).toBe(3620.5);
      expect(await analytics.weeklyRows(week, "expenses", 0)).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: `marketing:${expense}`, title: campaign.title, note: "Маркетинг" }),
      ]));
      expect(await ads.listAdExpenses("2026-12", true)).toHaveLength(1);
      expect(await ads.listAdExpenses("2027-01", true)).toHaveLength(0);

      expect(await ads.saveAdExpense(expense, id, 1, "2027-01", "2027-01-03", "3599.99", "")).toBe(true);
      expect(await finance.getExpenseMonths("2026-12", "2027-01")).toEqual({
        "2026-12": { total: 120.5, marketing: 0, count: 1 },
        "2027-01": { total: 3599.99, marketing: 3599.99, count: 1 },
      });
      expect((await analytics.weeklyReport(week)).expenses).toBe(120.5);
      expect(await finance.expenseMonthsBetween("2027-01-03", "2027-01-04")).toEqual([
        { period: "2027-01", total: 3599.99, marketing: 3599.99, count: 1 },
      ]);
    } finally {
      await finance.deleteExpense(manual, 1);
    }
  });

  it("различает подписку и объявления Авито, включая проверку вида оплаты при повторе", async () => {
    const avito = randomUUID();
    const other = randomUUID();
    for (const [id, platform] of [[avito, "avito"], [other, "yandex_direct"]] as const) {
      await ads.saveCampaign(id, null, {
        title: id, platform, status: "active", service: "", starts_on: "2026-12-01",
        ends_on: null, placement: "", publication_url: null, published_on: null,
      }, "/");
    }
    const subscription = randomUUID();
    const listing = randomUUID();
    expect(await ads.saveAdExpense(subscription, avito, null, "2026-12", "2026-12-20", "3000", "", "avito_subscription")).toBe(true);
    expect(await ads.saveAdExpense(subscription, avito, null, "2026-12", "2026-12-20", "3000", "", "avito_listing")).toBe(false);
    expect(await ads.saveAdExpense(listing, avito, null, "2026-12", "2026-12-20", "200", "", "avito_listing")).toBe(true);
    expect(await ads.saveAdExpense(randomUUID(), other, null, "2026-12", "2026-12-20", "200", "", "avito_listing")).toBe(false);
    expect((await ads.listAdExpenses("2026-12", true)).filter(item => item.campaign_id === avito)).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: subscription, kind: "avito_subscription" }),
      expect.objectContaining({ id: listing, kind: "avito_listing" }),
    ]));
    expect((await ads.campaignMetrics("2026-12")).get(avito)).toMatchObject({ spend: 3200, cash: 3200 });
    await db.query("UPDATE ad_expenses SET kind = NULL WHERE id = $1", [listing]);
    expect(await ads.listAdExpenses("2026-12", true)).toContainEqual(expect.objectContaining({ id: listing, kind: "other" }));
  });

  it("назначает один источник для каждого обращения и учитывает рублёвые оплаты без дублей", async () => {
    const ids = [randomUUID(),randomUUID()];
    for (const [index,id] of ids.entries()) await ads.saveCampaign(id,null,{
      title: `Кампания ${index}`, platform: index ? "avito" : "yandex_direct", status: "active", service: "",
      starts_on:"2026-12-01", ends_on:null, placement:"", publication_url:null, published_on:null,
    },"/");
    const link = (await ads.listCampaigns()).find(campaign => campaign.id===ids[0])!;
    const sameUtm = { utm_source:link.utm_source,utm_campaign:link.utm_campaign };
    const site = await request(sameUtm,"won");
    const offline = await request(null);
    const wrongSource = await request({ ...sameUtm, utm_source:"vk" });
    await db.query("UPDATE requests SET created_at='2026-11-30 21:30+00' WHERE id=ANY($1::uuid[])", [[site,offline,wrongSource]]);
    await db.query("INSERT INTO sales_deals (request_id,stage) VALUES ($1,'won')", [site]);
    await db.query(`INSERT INTO sales_payments (request_id,reference,paid_on,amount,currency,actor)
      VALUES ($1,'paid-rub','2027-01-10',1200,'RUB','primary'),($1,'paid-usd','2027-01-10',500,'USD','primary')`, [site]);
    await ads.setRequestCampaign(offline,ids[1]!,"call");
    expect(await ads.requestCampaignSource(site)).toMatchObject({ selected:"auto", campaign_id:ids[0] });
    expect(await ads.requestCampaignSource(wrongSource)).toMatchObject({ selected:"auto",campaign_id:null });
    const december = await ads.campaignMetrics("2026-12");
    expect(december.get(ids[0]!)).toMatchObject({ leads:1,won:1,revenue:1200 });
    expect(december.get(ids[1]!)).toMatchObject({ leads:1,won:0 });
    expect((await ads.campaignMetrics("2027-01")).get(ids[0]!)).toMatchObject({ leads:0,revenue:0 });
    await ads.setRequestCampaign(site,ids[1]!,"message");
    expect((await ads.campaignMetrics("2026-12")).get(ids[1]!)).toMatchObject({ leads:2,won:1,revenue:1200 });
    await db.query("UPDATE requests SET phone_digits='9001234567' WHERE id=ANY($1::uuid[])", [[site, offline]]);
    expect((await ads.campaignClientCounts()).get(ids[1]!)).toBe(1);
    expect((await ads.campaignRequests(ids[1]!, 1)).rows.map(item => item.id)).toEqual(expect.arrayContaining([site, offline]));
    await ads.setRequestCampaign(site,"exclude",null);
    expect(await ads.requestCampaignSource(site)).toMatchObject({ selected:"exclude",campaign_id:null });
    await ads.setRequestCampaign(site,"auto",null);
    expect((await ads.campaignMetrics("2026-12")).get(ids[0]!)).toMatchObject({ leads:1 });
  });

});
