import { randomUUID } from "node:crypto";
import { migrations } from "@/lib/db/migrations";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Работа с PostgreSQL. Нужна отдельная тестовая база: TEST_DATABASE_URL
 * (все таблицы в ней очищаются). Без переменной тесты пропускаются.
 */
const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

type Db = typeof import("@/lib/db");
type Repo = typeof import("@/lib/requests/repository");
type Sessions = typeof import("@/lib/admin/session-store");
let db: Db;
let repo: Repo;
let sessions: Sessions;

function sample(overrides: Partial<Parameters<Repo["createRequest"]>[0]> = {}) {
  return {
    submissionKey: randomUUID(),
    name: "Иван Петров",
    phone: "+7 999 123-45-67",
    email: "ivan@example.ru",
    service: "ocenka",
    serviceTitle: "Оценочная деятельность",
    message: "Нужна оценка квартиры для нотариуса",
    sourcePage: "/kontakty?usluga=sudebnaya-ekspertiza",
    context: null,
    consentRevision: "16.10.2026",
    ...overrides,
  };
}

suite("requests database", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    db = await import("@/lib/db");
    repo = await import("@/lib/requests/repository");
    sessions = await import("@/lib/admin/session-store");
    await db.ensureSchema();
  });

  beforeEach(async () => {
    await db.query("TRUNCATE requests, admin_sessions, admin_login_attempts CASCADE");
  });

  afterAll(async () => {
    await db?.closePool();
  });

  it("applies migrations idempotently", async () => {
    await db.closePool();
    await db.ensureSchema();
    const rows = await db.query<{ id: string }>("SELECT id FROM schema_migrations");
    expect(rows.map((row) => row.id)).toContain("001_requests_and_admin");
  });

  it("removes legacy attachments and allows empty descriptions without deleting requests", async () => {
    const migration = migrations.find(({ id }) => id === "016_remove_request_files_and_allow_empty_description")!;
    await db.withTransaction(async (client) => {
      await client.query(`
        CREATE TEMP TABLE requests (id integer PRIMARY KEY, message text NOT NULL
          CONSTRAINT requests_message_check CHECK (char_length(message) BETWEEN 1 AND 3000)) ON COMMIT DROP;
        CREATE TEMP TABLE request_files (id integer PRIMARY KEY, request_id integer REFERENCES requests(id)) ON COMMIT DROP;
        INSERT INTO requests VALUES (1, 'Старая заявка');
        INSERT INTO request_files VALUES (1, 1);
      `);
      await client.query(migration.sql);
      expect((await client.query("SELECT to_regclass('pg_temp.request_files') AS table")).rows).toEqual([{ table: null }]);
      expect((await client.query("SELECT id, message FROM requests")).rows).toEqual([{ id: 1, message: "Старая заявка" }]);
      await client.query("INSERT INTO requests VALUES (2, '')");
    });
    const { id } = await repo.createRequest(sample({ message: "" }));
    expect(await repo.getRequest(id)).toMatchObject({ message: "" });
  });

  it("creates a request with status new and does not duplicate the same submission", async () => {
    const input = sample();
    const first = await repo.createRequest(input);
    const second = await repo.createRequest(input);
    expect(first.created).toBe(true);
    expect(second).toEqual({ id: first.id, created: false });

    const stored = await repo.getRequest(first.id);
    expect(stored).toMatchObject({ name: "Иван Петров", status: "new", notes: "", sourcePage: "/kontakty?usluga=sudebnaya-ekspertiza" });
    expect((await repo.countRequests()).total).toBe(1);
  });

  it("screens public contact-only and repeated requests without dropping them", async () => {
    const first = await repo.createRequest(sample({ screenPublic:true, message:"+79991234567",fillDurationMs:14_000 }));
    expect(first.review).toBe(true);
    const next = await repo.createRequest(sample({ screenPublic:true, phone:"8 (999) 123-45-67", email:" IVAN@example.ru " }));
    expect(next.review).toBe(true);
    expect(await repo.getRequest(first.id)).toMatchObject({ reviewReasons:["fast_fill","contact_only"], reviewCompletedAt:null });
    expect(await repo.getRequest(next.id)).toMatchObject({ reviewReasons:["repeat_phone","repeat_email"] });
    const filter = { q:"", status:null, sort:"new", page:1, review:true } as const;
    expect((await repo.listRequests(filter)).items).toHaveLength(2);
    await repo.confirmRequestReview(next.id);
    expect((await repo.listRequests(filter)).items.map(row => row.id)).toEqual([first.id]);
    expect(await repo.getRequest(next.id)).toMatchObject({ reviewReasons:["repeat_phone","repeat_email"] });
    expect(await repo.getRequest(next.id)).toHaveProperty("reviewCompletedAt", expect.any(Date));
  });

  it("reads pre-update backups without screening columns", async () => {
    const saved = await repo.createRequest(sample());
    await db.query("UPDATE requests SET review_reasons=NULL WHERE id=$1", [saved.id]);
    expect(await repo.getRequest(saved.id)).toMatchObject({ reviewReasons:[], reviewCompletedAt:null });
    expect((await repo.listRequests({ q:"", status:null, sort:"new", page:1, review:true })).items).toEqual([]);
  });

  it("serializes parallel contact matches and accepts a new empty description", async () => {
    const result = await Promise.all([1,2,3].map(() => repo.createRequest(sample({ screenPublic:true, message:"" }))));
    expect(result.filter(row => row.review)).toHaveLength(2);
    const fresh = await repo.createRequest(sample({ screenPublic:true, phone:"+7 900 000-25-31", email:"another@example.test", message:"" }));
    expect(fresh.review).toBe(false);
  });

  it("shares rate counters and AI leases across concurrent requests", async () => {
    const { isRateLimited, withWebChatAiBudget } = await import("@/lib/rate-limit");
    const scope = randomUUID();
    expect((await Promise.all(Array.from({ length:10 }, () => isRateLimited(scope, 3)))).filter(blocked => !blocked)).toHaveLength(3);
    await db.query("UPDATE public_rate_limits SET expires_at=now()-interval '1 second'");
    expect(await isRateLimited(scope, 3)).toBe(false);
    let release!: () => void;
    const gate = new Promise<void>(done => { release=done; });
    let indexed = 0;
    let opened!: () => void;
    const ready = new Promise<void>(done => { opened=done; });
    const jobs = Array.from({ length:4 }, () => withWebChatAiBudget(async () => {
      if (++indexed === 4) opened();
      await gate;
      return true;
    }));
    try {
      await Promise.race([ready, Promise.all(jobs)]);
      expect(indexed).toBe(4);
      expect(await withWebChatAiBudget(async () => true)).toBeUndefined();
    } finally {
      release();
      await Promise.all(jobs);
    }
    await expect(withWebChatAiBudget(async () => { throw new Error("provider"); })).rejects.toThrow("provider");
    expect(await db.query("SELECT 1 FROM webchat_ai_leases")).toEqual([]);
  });

  it("cleans retired service URLs from new submissions and historical records", async () => {
    const { id } = await repo.createRequest(sample({ sourcePage: "/kontakty?usluga=ocenka&utm_source=direct" }));
    const stored = await db.query<{ source_page: string }>("SELECT source_page FROM requests WHERE id = $1", [id]);
    expect(stored[0]?.source_page).toBe("/kontakty?utm_source=direct");

    await db.query("UPDATE requests SET source_page = $2, attribution = $3 WHERE id = $1", [
      id,
      "/kontakty?usluga=ocenka-kvartiry&utm_source=yandex",
      JSON.stringify({ landing: "/uslugi/ocenka-kvartiry", utm_source: "yandex" }),
    ]);
    expect(await repo.getRequest(id)).toMatchObject({
      sourcePage: "/kontakty?utm_source=yandex",
      attribution: { landing: "/uslugi/sudebnaya-ekspertiza", utm_source: "yandex" },
    });
  });

  it("handles concurrent double submission", async () => {
    const input = sample();
    const results = await Promise.all([repo.createRequest(input), repo.createRequest(input), repo.createRequest(input)]);
    expect(results.filter((result) => result.created)).toHaveLength(1);
    expect((await repo.countRequests()).total).toBe(1);
  });

  it("rejects invalid data at the database level", async () => {
    await expect(repo.createRequest(sample({ name: "x".repeat(101) }))).rejects.toThrow();
    await expect(db.query("UPDATE requests SET status = 'hacked'")).resolves.toEqual([]);
    const { id } = await repo.createRequest(sample());
    await expect(db.query("UPDATE requests SET status = 'hacked' WHERE id = $1", [id])).rejects.toThrow();
  });

  it("searches by name, phone and email and filters by status", async () => {
    const a = await repo.createRequest(sample({ name: "Анна Смирнова", phone: "8 (916) 555-11-22", email: "anna@mail.ru" }));
    await repo.createRequest(sample({ name: "Олег 100%", phone: "", email: "oleg@firma.ru" }));
    await repo.updateRequest(a.id, { status: "done", notes: "" });

    const list = (q: string, status: "done" | null = null) =>
      repo.listRequests({ q, status, sort: "new", page: 1 }).then((result) => result.items.map((item) => item.name));

    expect(await list("смирн")).toEqual(["Анна Смирнова"]);
    expect(await list("+7 916 555 11 22")).toEqual(["Анна Смирнова"]);
    expect(await list("555-11")).toEqual(["Анна Смирнова"]);
    expect(await list("FIRMA.RU")).toEqual(["Олег 100%"]);
    expect(await list("100%")).toEqual(["Олег 100%"]);
    expect(await list("%")).toEqual(["Олег 100%"]);
    expect(await list("", "done")).toEqual(["Анна Смирнова"]);
    expect(await list("олег", "done")).toEqual([]);
  });

  it("sorts by creation date", async () => {
    const first = await repo.createRequest(sample({ name: "Первый" }));
    const second = await repo.createRequest(sample({ name: "Второй" }));
    await db.query("UPDATE requests SET created_at = now() - interval '1 day' WHERE id = $1", [first.id]);
    const newest = await repo.listRequests({ q: "", status: null, sort: "new", page: 1 });
    const oldest = await repo.listRequests({ q: "", status: null, sort: "old", page: 1 });
    expect(newest.items.map((item) => item.id)).toEqual([second.id, first.id]);
    expect(oldest.items.map((item) => item.id)).toEqual([first.id, second.id]);
  });

  it("updates status and notes, deletes requests", async () => {
    const { id } = await repo.createRequest(sample());
    expect(await repo.updateRequest(id, { status: "waiting_client", notes: "Перезвонить в пятницу" })).toBe(true);
    expect(await repo.getRequest(id)).toMatchObject({ status: "waiting_client", notes: "Перезвонить в пятницу" });
    expect(await repo.deleteRequest(id)).toBe(true);
    expect(await repo.getRequest(id)).toBeNull();
    expect(await repo.updateRequest(id, { status: "done", notes: "" })).toBe(false);
    expect(await repo.getRequest("not-a-uuid")).toBeNull();
  });

  it("binds sessions to each account and keeps tokens hashed", async () => {
    const { token } = await db.withTransaction(client => sessions.createPersistentSession("primary","Chrome · Linux",client));
    const manager = await db.withTransaction(client => sessions.createPersistentSession("manager","Firefox · Linux",client));
    expect(await sessions.getSessionAccount(token)).toBe("primary");
    expect(await sessions.getSessionAccount(manager.token)).toBe("manager");
    const [stored] = await db.query<{ token_hash: string }>("SELECT token_hash FROM admin_sessions WHERE account = 'primary'");
    expect(stored?.token_hash).not.toBe(token);
    expect(stored?.token_hash).toBe(sessions.hashToken(token));
    expect(await sessions.getSessionAccount("forged-token")).toBeNull();

    const legacy = "old-shared-login-token";
    await db.query("INSERT INTO admin_sessions (token_hash, expires_at) VALUES ($1, now() + interval '1 hour')", [sessions.hashToken(legacy)]);
    expect(await sessions.getSessionAccount(legacy)).toBeNull();

    await sessions.deleteAccountSessions("primary");
    expect(await sessions.getSessionAccount(token)).toBeNull();
    expect(await sessions.getSessionAccount(manager.token)).toBe("manager");

    const next = await db.withTransaction(client => sessions.createPersistentSession("primary","Edge · Windows",client));
    await sessions.deleteSession(next.token);
    expect(await sessions.getSessionAccount(next.token)).toBeNull();

    await db.query("UPDATE admin_sessions SET expires_at = now() - interval '1 second' WHERE account = 'manager'");
    expect(await sessions.getSessionAccount(manager.token)).toBeNull();
  });

  it("alerts once when production captcha is unconfigured", async () => {
    const { checkCaptchaConfiguration } = await import("@/lib/ops/captcha");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SMARTCAPTCHA_SITE_KEY", undefined);
    vi.stubEnv("SMARTCAPTCHA_SERVER_KEY", undefined);
    try {
      await checkCaptchaConfiguration();
      await checkCaptchaConfiguration();
      expect(await db.query("SELECT operation FROM system_events WHERE operation='captcha_configuration'")).toHaveLength(1);
      expect(await db.query("SELECT id FROM notifications WHERE dedupe_key LIKE 'captcha:configuration:%'")).toHaveLength(1);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("uses a one-time email code and revokes only devices from the current account", async () => {
    const { newEmailChallenge, verifyEmailChallenge } = await import("@/lib/admin/email-code");
    vi.stubEnv("SMTP_PASSWORD", "test-only-mail-secret");
    vi.stubEnv("ADMIN_PASSWORD", "fixture-password-primary");
    vi.stubEnv("ADMIN_MANAGER_PASSWORD", "fixture-password-manager");
    try {
      const firstChallenge = await newEmailChallenge("primary");
      const wrong = firstChallenge.code === "000000" ? "000001" : "000000";
      expect(await verifyEmailChallenge(firstChallenge.token, wrong, "test")).toBeNull();
      const results = await Promise.all([1,2].map(() => verifyEmailChallenge(firstChallenge.token, firstChallenge.code, "Firefox")));
      expect(results.filter(Boolean)).toHaveLength(1);
      const first = results.find(Boolean)!;
      const secondChallenge = await newEmailChallenge("primary");
      const second = (await verifyEmailChallenge(secondChallenge.token, secondChallenge.code, "Chrome"))!;
      const manager = await db.withTransaction(client => sessions.createPersistentSession("manager", "Safari", client));
      expect((await db.query("SELECT expires_at FROM admin_sessions")).every(row => row.expires_at === null)).toBe(true);
      const devices = await sessions.listAdminDevices("primary", first.token);
      expect(devices.map(device => [device.label, device.current])).toEqual([["Firefox",true],["Chrome",false]]);
      const [foreign] = await sessions.listAdminDevices("manager", manager.token);
      await sessions.revokeAdminDevice("primary", foreign!.id, first.token);
      expect(await sessions.getSessionAccount(manager.token)).toBe("manager");
      await sessions.revokeAdminDevice("primary", devices.find(device => !device.current)!.id, first.token);
      expect(await sessions.getSessionAccount(second.token)).toBeNull();
      expect(await sessions.getSessionAccount(first.token)).toBe("primary");

      const locked = await newEmailChallenge("primary");
      const invalid = locked.code === "000000" ? "000001" : "000000";
      for (let i=0; i<5; i++) expect(await verifyEmailChallenge(locked.token, invalid, "test")).toBeNull();
      expect(await verifyEmailChallenge(locked.token, locked.code, "test")).toBeNull();

      const expired = await newEmailChallenge("primary");
      await db.query("UPDATE admin_email_challenges SET expires_at=now()-interval '1 second' WHERE token_hash=$1", [sessions.hashToken(expired.token)]);
      expect(await verifyEmailChallenge(expired.token, expired.code, "test")).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
