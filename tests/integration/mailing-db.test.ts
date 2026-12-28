import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;
const { send } = vi.hoisted(() => ({ send: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/mail", () => ({ isMailConfigured: () => true, sendMailingMessage: send }));

let db: typeof import("@/lib/db");
let requests: typeof import("@/lib/requests/repository");
let subscriptions: typeof import("@/lib/mailing/repository");
let worker: typeof import("@/lib/mailing/worker");

function create(email: string, overrides: Partial<Parameters<typeof requests.createRequest>[0]> = {}) {
  return requests.createRequest({
    submissionKey: randomUUID(), name: "Тестовый клиент", phone: "", email, service: "", serviceTitle: "",
    message: "Экспертиза качества отделки", sourcePage: "/kontakty", context: null, consentRevision: "test",
    screenPublic: true, fillDurationMs: 30_000, ...overrides,
  });
}

async function tokens(email: string) {
  const [result] = await db.query<{ confirmation_token: string; unsubscribe_token: string }>(
    "SELECT confirmation_token,unsubscribe_token FROM mailing_subscriptions WHERE email=$1", [email],
  );
  return result;
}

suite("рассылки CRM в PostgreSQL", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    db = await import("@/lib/db");
    requests = await import("@/lib/requests/repository");
    subscriptions = await import("@/lib/mailing/repository");
    worker = await import("@/lib/mailing/worker");
    await db.ensureSchema();
  });
  beforeEach(async () => {
    send.mockClear();
    await db.query("TRUNCATE mailing_campaigns, requests CASCADE");
  });
  afterAll(async () => {
    await db?.closePool();
  });

  it("собирает контакты и принимает в рассылку после отдельного подтверждения", async () => {
    await create("NOLIST@example.test");
    await create("User@example.test", { mailingConsent: true });
    await create("noform@example.test", { channel: "telegram", mailingConsent: true });
    const review = await create("review@example.test", { mailingConsent: true, fillDurationMs: 10_000 });
    expect((await subscriptions.listMailingContacts("", 0)).total).toBe(4);
    expect((await subscriptions.listMailingContacts("USER", 0)).contacts[0]).toMatchObject({ email: "User@example.test", name: "Тестовый клиент" });
    expect(await subscriptions.countMailingAudience()).toBe(0);
    expect(await tokens("nolist@example.test")).toBeUndefined();
    expect(await tokens("noform@example.test")).toBeUndefined();
    const user = await tokens("user@example.test");
    if (!user) throw new Error("Подписка не сохранена");
    expect(await subscriptions.confirmMailingSubscription(user.confirmation_token)).toBe(false);
    await worker.deliverMailings();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("user@example.test", expect.objectContaining({ subject: "Подтвердите подписку на письма «Интегро»" }));
    expect(await subscriptions.confirmMailingSubscription(user.confirmation_token)).toBe(true);
    expect(await subscriptions.confirmMailingSubscription(user.confirmation_token)).toBe(false);
    expect(await subscriptions.countMailingAudience()).toBe(1);
    await requests.confirmRequestReview(review.id);
    await worker.deliverMailings();
    expect(send).toHaveBeenCalledWith("review@example.test", expect.objectContaining({ subject: "Подтвердите подписку на письма «Интегро»" }));
  });

  it("запрос звонка сохраняет телефон и не подменяет известное имя в контактах", async () => {
    const phone = "+7 900 432-10-98";
    const callback = { name: "Обратный звонок", context: "Обратный звонок", phone, message: "" };
    await create("", callback);
    expect((await subscriptions.listMailingContacts(phone, 0)).contacts).toEqual([
      expect.objectContaining({ name: "", phone, email: "" }),
    ]);
    await create("", { phone, name: "Иван" });
    await create("", callback);
    expect((await subscriptions.listMailingContacts(phone, 0)).contacts).toEqual([
      expect.objectContaining({ name: "Иван", phone, email: "" }),
    ]);
  });

  it("создаёт одну доставку на email и учитывает отписку после постановки в очередь", async () => {
    for (const email of ["alice@example.test", "bob@example.test"]) {
      await create(email, { mailingConsent: true });
    }
    await create("ALICE@example.test", { mailingConsent: true });
    await create("old@example.test");
    await worker.deliverMailings();
    const alice = await tokens("alice@example.test");
    const bob = await tokens("bob@example.test");
    if (!alice || !bob) throw new Error("Подписки не сохранены");
    await subscriptions.confirmMailingSubscription(alice.confirmation_token);
    await subscriptions.confirmMailingSubscription(bob.confirmation_token);
    expect(await subscriptions.countMailingAudience()).toBe(2);

    const id = randomUUID();
    expect(await subscriptions.enqueueMailing(id, "Новости", "Текст <script>", "primary", 1)).toBe("changed");
    expect(await subscriptions.listMailings()).toHaveLength(0);
    expect(await subscriptions.enqueueMailing(id, "Новости", "Текст <script>", "primary", 2)).toBe("queued");
    expect(await subscriptions.enqueueMailing(id, "Новости", "Текст <script>", "primary", 2)).toBe("queued");
    expect(await subscriptions.unsubscribeMailing(bob.unsubscribe_token)).toBe(true);
    send.mockClear();
    await worker.deliverMailings();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("alice@example.test", expect.objectContaining({
      subject: "Новости",
      html: expect.stringContaining("&lt;script&gt;"),
      headers: expect.objectContaining({ "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" }),
    }));
    expect((await subscriptions.listMailings())[0]).toMatchObject({ total: 2, accepted: 1, waiting: 0, skipped: 1 });
  });
});
