import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type * as Db from "@/lib/db";
import type * as Repo from "@/lib/tax-calendar/repository";
import type * as Reminders from "@/lib/tax-calendar/reminders";

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

suite("календарь налогов в PostgreSQL", () => {
  let db: typeof Db;
  let repo: typeof Repo;
  let reminders: typeof Reminders;
  const id = "insurance_payment:2026-11";

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    db = await import("@/lib/db");
    repo = await import("@/lib/tax-calendar/repository");
    reminders = await import("@/lib/tax-calendar/reminders");
    await db.ensureSchema();
    await db.query("TRUNCATE tax_obligations CASCADE");
    await db.query("DELETE FROM notifications WHERE type='tax_deadline'");
  });

  afterAll(async () => {
    await db?.query("TRUNCATE tax_obligations CASCADE");
    await db?.query("DELETE FROM notifications WHERE type='tax_deadline'");
    await db?.closePool();
  });

  it("загружает календарь и сохраняет состояние, фактические данные и вложения при повторном импорте", async () => {
    const events = await repo.listTaxEvents("2026-12");
    const draft = events.find(event => event.id === id)!;
    const settings = await repo.getTaxSettings("2026");
    expect(repo.taxAmounts(draft,settings,"2027-01-01")).toMatchObject({ status: "review", actual: null, plan: null, debt: null });
    await db.query("UPDATE tax_obligations SET plan_amount=1000,due_override='2026-12-29',revision=2 WHERE id=$1", [id]);
    await db.query("INSERT INTO tax_documents (id,obligation_id,kind,name,content,actor) VALUES (gen_random_uuid(),$1,'receipt','test.pdf',$2,'primary')",
      [id,Buffer.from("%PDF-")]);
    await Promise.all([repo.importTaxCalendar(),repo.importTaxCalendar()]);
    expect(await db.query("SELECT count(*)::int AS n FROM tax_obligations")).toEqual([{ n: 259 }]);
    const after = await repo.getTaxEvent(id);
    expect(after?.event).toMatchObject({ plan_amount:"1000.00", due:"2026-12-29", revision:2 });
    expect(after?.documents[0]).toMatchObject({ kind:"receipt", name:"test.pdf" });
    const nextYear = await repo.listTaxEvents("2027-03");
    expect((await repo.listTaxEvents("2028-03")).find(event => event.id === "usn_return:2027")?.due).toMatch(/^2028/);
    expect(nextYear.find(event => event.id === "injury_payment:2027-01")?.agency).toBe("ФНС");
    expect((await repo.listTaxEvents("2027-04")).find(event => event.id === "efs1_section2:2027-Q1")?.applicability).toBe("excluded");
    expect((await repo.getTaxSettings("2027")).rates).toMatchObject({ mrot: 28935, insurance_limit: 3311000, injury_rate: null });
  });

  it("напоминает только о проверенном применимом событии за 14, 7, 3 и 1 день, включая параллельные запуски", async () => {
    await db.query("UPDATE tax_obligations SET due_override=NULL WHERE id=$1", [id]);
    const first = new Date("2026-12-13T21:01:00Z");
    await reminders.enqueueTaxReminders(first);
    expect(await db.query("SELECT id FROM notifications WHERE type='tax_deadline'")).toEqual([]);
    await db.query("UPDATE tax_obligations SET applicability='applies',execution='open',deadline_source='НК',checked_on='2026-12-14',execution_evidence='Сверка' WHERE id=$1", [id]);
    await Promise.all([reminders.enqueueTaxReminders(first),reminders.enqueueTaxReminders(first)]);
    for (const date of ["2026-12-21","2026-12-25","2026-12-27","2026-12-28"]) await reminders.enqueueTaxReminders(new Date(date));
    expect((await db.query<{ dedupe_key: string }>("SELECT dedupe_key FROM notifications WHERE type='tax_deadline'")).map(row => row.dedupe_key.split(":").at(-1)).sort()).toEqual(["1","14","3","7"]);
  });

  it("показывает остаток только по сверке, а факт относит на месяц оплаты", async () => {
    await db.query(`UPDATE tax_obligations SET applicability='applies',execution='open',deadline_source='НК',
      checked_on='2027-01-04', execution_evidence='Сверка ЕНС',actual_amount=250,executed_on='2027-01-04',debt_amount=750 WHERE id=$1`, [id]);
    const event = (await repo.getTaxEvent(id))!.event;
    expect(repo.taxAmounts(event,await repo.getTaxSettings("2026"),"2027-01-04")).toMatchObject({ status:"overdue", debt:750 });
    expect(await repo.getTaxFinance("2026-12")).toMatchObject({ plan:1000, fact:null });
    expect(await repo.getTaxFinance("2027-01")).toMatchObject({ fact:250 });
    const months = await repo.getTaxPaymentHistory("2027");
    expect(months[0]).toEqual({ period:"2027-01", taxes:null, insurance:250, other:null });
    expect(months[1]).toEqual({ period:"2027-02", taxes:null, insurance:null, other:null });
  });
});
