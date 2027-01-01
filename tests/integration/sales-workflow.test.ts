import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

suite("Регламент отдела продаж", () => {
  let db: typeof import("@/lib/db");
  let sales: typeof import("@/lib/sales-workflow/repository");
  let requests: typeof import("@/lib/requests/repository");
  let overview: typeof import("@/lib/sales-workflow/overview");
  let document: typeof import("@/lib/sales-workflow/document");

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    db = await import("@/lib/db");
    sales = await import("@/lib/sales-workflow/repository");
    requests = await import("@/lib/requests/repository");
    overview = await import("@/lib/sales-workflow/overview");
    document = await import("@/lib/sales-workflow/document");
    await db.ensureSchema();
  });
  beforeEach(async () => {
    await db.query("TRUNCATE requests,sales_revenue,sales_reconciliation,notifications CASCADE");
    await db.query("DELETE FROM app_settings WHERE key='sales_calendar'");
  });
  afterAll(async () => { await db?.closePool(); });

  const calendar = { days: [1,2,3,4,5], open:"10:00", close:"20:00", closed:[],
    phone:5, site:5, messages:10, standardQuote:120, complexQuoteDays:1, maturityDays:30, handoff:30, followDays:[3,7,14] };
  async function create(key = randomUUID()) {
    return requests.createRequest({
      submissionKey:key, name:"Тестовый клиент", phone:"+7 900 000-00-01", email:"client@example.test",
      service:"ekspertnye-issledovaniya", serviceTitle:"Экспертные исследования", message:"Нужно исследование",
      sourcePage:"/kontakty", context:null, consentRevision:"15.12.2026",
    });
  }
  async function update(id: string, stage: import("@/lib/sales-workflow/rules").SalesStage,
    extra: Partial<Parameters<typeof sales.saveSalesDeal>[2]> = {}, actor: "manager" | "primary" = "manager") {
    const deal = (await sales.getSalesDeal(id))!;
    await sales.saveSalesDeal(id,actor,{
      revision:deal.revision, stage, detail:deal.details, responsible:"manager", coordinator:"primary",
      nextAt:new Date(Date.now()+86400000), nextAction:"Перезвонить", lossReason:"", lossComment:"",
      exception:"", noContact:false, managerLoss:false, relation:null, related:null, ...extra,
    });
  }

  it("сохраняет старые данные, повтор не создаёт заявку, регламент включается после настройки", async () => {
    const key = randomUUID();
    const {id} = await create(key);
    await db.query("UPDATE requests SET stage='priced', notes='Старые данные', deal_amount=15000 WHERE id=$1", [id]);
    expect(await create(key)).toEqual({id,created:false});
    await sales.syncNewSalesDeals();
    expect(await sales.getSalesDeal(id)).toBeNull();
    await sales.openSalesDeal(id,"manager");
    expect(await sales.getSalesDeal(id)).toMatchObject({stage:"contract", details:{}});
    expect(await requests.getRequest(id)).toMatchObject({stage:"priced",notes:"Старые данные",dealAmount:"15000.00"});
    await sales.saveSalesCalendar(calendar);
    const fresh = await create();
    await sales.syncNewSalesDeals();
    await sales.syncNewSalesDeals();
    expect((await db.query("SELECT key FROM sales_tasks WHERE request_id=$1",[fresh.id]))).toEqual([{key:"first"}]);
  });

  it("проверяет поля, фиксирует недозвон, создаёт просрочку один раз и отменяет задачи при отказе", async () => {
    await sales.saveSalesCalendar(calendar);
    const {id} = await create();
    await sales.openSalesDeal(id,"manager");
    await expect(update(id,"contact")).rejects.toThrow(/попытка/);
    await sales.registerContact(id,"manager","no_answer","Клиент не ответил.");
    expect(await requests.getRequest(id)).toMatchObject({ stage: "no_answer", status: "no_answer", stageBeforeNoAnswer: "request", lossReasonId: null });
    await update(id,"contact");
    expect(await requests.getRequest(id)).toMatchObject({ stage: "request", status: "in_progress", stageBeforeNoAnswer: null });
    await sales.registerContact(id,"manager","no_answer","Не ответил на повторный звонок.");
    await sales.registerContact(id,"manager","reached","Ответил.");
    expect(await requests.getRequest(id)).toMatchObject({ stage: "request", status: "in_progress", stageBeforeNoAnswer: null });
    await expect(update(id,"qualification")).rejects.toThrow(/потребность/);
    await update(id,"qualification",{detail:{needed:"Определить дефекты",region:"Москва",goal:"Для претензии",timing:"В течение месяца"}});
    await expect(update(id,"documents")).rejects.toThrow(/материалов/);
    await update(id,"documents",{detail:{documents:"Акты и фотографии"}});
    await db.query("UPDATE sales_tasks SET due_at=now()-interval '2 minutes' WHERE request_id=$1 AND kind='documents'",[id]);
    await overview.enqueueSalesOverdue();
    await overview.enqueueSalesOverdue();
    expect(await db.query("SELECT channel FROM notifications")).toEqual([{channel:"sales"}]);
    expect(await db.query("SELECT id FROM notification_deliveries")).toHaveLength(0);
    await expect(update(id,"lost")).rejects.toThrow(/причину/);
    await update(id,"lost",{lossReason:"Нет связи",lossComment:"Клиент не ответил.",noContact:true});
    expect(await requests.getRequest(id)).toMatchObject({stage:"lost",lossComment:"Клиент не ответил."});
    expect(await db.query("SELECT key FROM sales_tasks WHERE request_id=$1 AND completed_at IS NULL AND cancelled_at IS NULL",[id])).toHaveLength(0);
    await expect(update(id,"contact",{exception:"Контакты возобновились."})).rejects.toThrow(/руководителю/);
    await update(id,"deferred",{exception:"Клиент попросил вернуться в следующем месяце."},"primary");
    expect(await sales.getSalesDeal(id)).toMatchObject({stage:"deferred"});
  });

  it("хранит версии КП, обеспечивает идемпотентность касаний и приём координатором", async () => {
    await sales.saveSalesCalendar({...calendar, days:[0,1,2,3,4,5,6]});
    const {id} = await create();
    await sales.openSalesDeal(id,"manager");
    const lib = await document.getSalesDocument();
    expect(lib.scripts).toHaveLength(13);
    expect(lib.templates).toHaveLength(4);
    const [version,draft] = await Promise.all([
      sales.storeProposal(id,"manager","КП-01",{},"Первый текст КП",true),
      sales.storeProposal(id,"manager","КП-02",{},"Новый текст КП",false),
    ]);
    expect(new Set([version,draft])).toEqual(new Set([1,2]));
    const final = await sales.storeProposal(id,"manager","КП-01",{},"Окончательный текст КП",true);
    expect(final).toBe(3);
    await update(id,"proposal_ready",{detail:{approvals:"Цена утверждена",contract:"Договор А-01",startTerms:"Договор подписан. Оплата после приёмки.",handoff:"Акты получены."},exception:"Перенесена квалифицированная сделка."},"primary");
    await expect(sales.markProposalSent(id,"manager",version,"Почта",null)).rejects.toThrow(/последней/);
    await sales.markProposalSent(id,"manager",final,"Почта",null);
    await expect(sales.markProposalSent(id,"manager",final,"Почта",null)).rejects.toThrow(/один раз/);
    expect(await db.query("SELECT key FROM sales_tasks WHERE request_id=$1 AND kind='followup'",[id])).toHaveLength(4);
    expect(await db.query("SELECT id FROM notification_deliveries")).toHaveLength(0);
    await update(id,"contract");
    await update(id,"payment");
    await db.query("UPDATE requests SET contract_date=current_date,deal_amount=160000,payment_status='none' WHERE id=$1",[id]);
    await update(id,"won");
    await expect(sales.handoffDecision(id,"manager",true,"")).rejects.toThrow(/учётной записи/);
    await sales.handoffDecision(id,"primary",false,"Уточнить дату осмотра.");
    await sales.resubmitHandoff(id,"manager");
    await sales.handoffDecision(id,"primary",true,"");
    expect(await sales.getSalesDeal(id)).toMatchObject({stage:"won",accepted_at:expect.any(Date)});
    expect(await requests.getRequest(id)).toMatchObject({stage:"won",paymentStatus:"none"});
    expect(await db.query("SELECT key FROM sales_tasks WHERE request_id=$1 AND completed_at IS NULL AND cancelled_at IS NULL",[id])).toEqual([]);
    const kpi = await overview.salesKpi(new Date().toISOString().slice(0,7),30);
    expect(kpi.totals.find(row=>row.currency==="RUB")).toMatchObject({contracts:"160000.00",payments:"0",revenue:null});
  });

  it("связывает дубль с исходной сделкой без удаления заявок", async () => {
    const first = await create(), other = await create();
    await sales.openSalesDeal(first.id,"manager");
    await sales.openSalesDeal(other.id,"manager");
    await update(other.id,"new",{related:first.id,relation:"duplicate"});
    expect(await sales.getSalesDeal(other.id)).toMatchObject({related_request:first.id,relation:"duplicate"});
    await expect(update(first.id,"new",{related:other.id,relation:"duplicate"})).rejects.toThrow(/циклическую/);
    expect(await db.query("SELECT id FROM requests")).toHaveLength(2);
    expect((await overview.getDealExtras(first.id)).candidates.map(candidate=>candidate.id)).toEqual([other.id]);
  });
  it("учитывает части оплаты в месяцах поступления и не дублирует проведённый платёж", async () => {
    const {id} = await create();
    await sales.openSalesDeal(id,"manager");
    await db.query(`UPDATE requests SET stage='priced',deal_amount=160000,contract_date='2026-01-15',
      payment_status='partial', paid_amount=10000,paid_at='2026-01-20' WHERE id=$1`,[id]);
    await sales.recordSalesPayment(id,"manager",{reference:"INV-01",amount:"150000.00",date:"2026-02-02"});
    await sales.recordSalesPayment(id,"manager",{reference:"INV-01",amount:"150000.00",date:"2026-02-02"});
    await expect(sales.recordSalesPayment(id,"manager",{reference:"INV-01",amount:"1000.00",date:"2026-02-02"})).rejects.toThrow(/уже записан/);
    expect(await sales.listSalesPayments(id)).toHaveLength(2);
    expect(await requests.getRequest(id)).toMatchObject({paymentStatus:"paid",paidAmount:"160000.00"});
    await db.query("INSERT INTO sales_revenue(reference,recognized_on,amount,currency) VALUES ('REV-1','2026-02-10',50000,'RUB')");
    expect((await overview.salesKpi("2026-01",30)).totals[0]).toMatchObject({contracts:"160000.00",payments:"10000.00",revenue:null});
    expect((await overview.salesKpi("2026-02",30)).totals[0]).toMatchObject({contracts:"0",payments:"150000.00",revenue:"50000.00"});

    const finance = await import("@/lib/sales-plan/repository");
    const weekly = await import("@/lib/analytics/weekly-repository");
    expect((await finance.getAutoFacts("2026-01")).byDirection.sud_zaklyuchenie).toMatchObject({ revenue: 10000, sales: 1 });
    expect((await finance.getAutoFacts("2026-02")).byDirection.sud_zaklyuchenie).toMatchObject({ revenue: 150000, sales: 1 });
    expect((await finance.getHistory("2026-02", 2)).map(month => month.auto.sud_zaklyuchenie?.revenue)).toEqual([10000, 150000]);
    const january = { from: "2026-01-19", to: "2026-01-25" };
    const february = { from: "2026-02-02", to: "2026-02-08" };
    expect((await weekly.weeklyReport(january)).revenue).toBe(10000);
    expect((await weekly.weeklyReport(february)).revenue).toBe(150000);
    expect(await weekly.weeklyRows(january, "payments", 0)).toMatchObject([{ id, amount: "10000.00" }]);
    await db.query("INSERT INTO sales_plans(period,direction_id,revenue_plan) VALUES ('2026-02-01','sud_zaklyuchenie',200000)");
    expect(await weekly.weeklyPlan("2026-02-08")).toMatchObject({ plan: 200000, progress: 0.75 });
  });

});
