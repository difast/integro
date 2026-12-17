import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

suite("заготовка переписки Авито", () => {
  let db: typeof import("@/lib/db");
  let messages: typeof import("@/lib/avito/messages");
  let adapters: typeof import("@/lib/avito/adapter");
  let repo: typeof import("@/lib/chat/repository");

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    db = await import("@/lib/db");
    messages = await import("@/lib/avito/messages");
    adapters = await import("@/lib/avito/adapter");
    repo = await import("@/lib/chat/repository");
    await db.ensureSchema();
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await db?.closePool();
  });

  it("сохраняет отдельные диалоги по объявлениям, подавляет дубли и связывает исходящий ответ с внешним чатом", async () => {
    const accountId = randomUUID();
    const message = {
      accountId,
      threadId: "v2:chat-with-815",
      messageId: "message-1",
      receivedAt: new Date(),
      text: "Нужно проверить ремонт",
      contact: { id: "815", name: "Анна" },
      listing: { id: "listing-7", title: "Экспертиза ремонта" },
    };

    const results = await Promise.all([messages.saveAvitoMessage(message), messages.saveAvitoMessage(message)]);
    const { clientId } = results.find(({ inserted }) => inserted)!;
    expect(results).toContainEqual({ clientId, inserted: false });
    expect(await repo.getChatClient(clientId)).toMatchObject({
      channel: "avito", mode: "operator", needsReply: true, externalUserId: "815", avitoListingTitle: "Экспертиза ремонта",
    });
    expect((await db.query("SELECT title FROM notifications WHERE channel = 'avito' AND link LIKE $1", [`%/${clientId}?%`])))
      .toEqual([{ title: "Новое сообщение · Авито" }]);

    const second = await messages.saveAvitoMessage({ ...message, threadId: "v2:other-listing", listing: { id: "listing-8", title: "Проверка сметы" } });
    expect(second.clientId).not.toBe(clientId);
    const { listChatClients } = repo;
    const filtered = await listChatClients({ channel: "avito", filter: "needs_reply", q: "Экспертиза ремонта", period: "", page: 1 });
    expect(filtered.items.map(({ id }) => id)).toContain(clientId);
    expect(filtered.items.map(({ id }) => id)).not.toContain(second.clientId);

    expect(adapters.avitoAdapter.isEnabled()).toBe(false);
    const sendText = vi.fn().mockResolvedValue("remote-reply-1");
    const simulated = adapters.createAvitoAdapter({ sendText });
    const send = vi.spyOn(adapters.avitoAdapter, "send").mockImplementation(simulated.send);
    try {
      const idempotencyKey = randomUUID();
      const result = await repo.sendOperatorReply(clientId, "Уточните, пожалуйста, адрес.", idempotencyKey);
      expect(result.status).toBe("sent");
      expect(sendText).toHaveBeenCalledExactlyOnceWith(accountId, message.threadId, "Уточните, пожалуйста, адрес.");
      expect((await repo.sendOperatorReply(clientId, "Уточните, пожалуйста, адрес.", idempotencyKey)).duplicate).toBe(true);
      expect(sendText).toHaveBeenCalledTimes(1);
    } finally {
      send.mockRestore();
    }
  });
});
