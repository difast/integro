import "server-only";
import { createHmac, randomUUID } from "node:crypto";
import { isDatabaseConfigured, query, withTransaction } from "@/lib/db";

export const PUBLIC_WINDOW_SECONDS = 14 * 60;
const local = new Map<string, { hits: number; expiry: number }>();
const cleanupLocal = setInterval(() => {
  const now = Date.now();
  for (const [key, state] of local) if (state.expiry <= now) local.delete(key);
}, 60_000);
cleanupLocal.unref();
let nextCleanup = 0;

export async function purgePublicLimits(): Promise<void> {
  await query("DELETE FROM public_rate_limits WHERE expires_at <= now()");
  await query("DELETE FROM webchat_ai_leases WHERE expires_at <= now()");
}

export async function isRateLimited(key: string, limit = 5, seconds = PUBLIC_WINDOW_SECONDS): Promise<boolean> {
  // Срок и счётчик атомарны в БД. Внутрипроцессный режим сохраняет поддержку установки только с SMTP.
  const digest = createHmac("sha256", process.env.SMARTCAPTCHA_SERVER_KEY || "integro-public-rate").update(key).digest("hex");
  const now = Date.now();
  if (!isDatabaseConfigured()) {
    const entry = local.get(digest);
    const state = entry && entry.expiry > now ? entry : undefined;
    if (state && state.hits >= limit) return true;
    if (state) state.hits++;
    else local.set(digest, { hits: 1, expiry: now + seconds * 1000 });
    return false;
  }
  if (now >= nextCleanup) {
    nextCleanup = now + 60_000;
    await query("DELETE FROM public_rate_limits WHERE expires_at <= now()");
  }
  const rows = await query(
    `INSERT INTO public_rate_limits AS limits (key,hits,expires_at) VALUES ($1,1,now()+make_interval(secs=>$3))
     ON CONFLICT (key) DO UPDATE SET
       hits=CASE WHEN limits.expires_at<=now() THEN 1 ELSE limits.hits+1 END,
       expires_at=CASE WHEN limits.expires_at<=now() THEN EXCLUDED.expires_at ELSE limits.expires_at END
     WHERE limits.expires_at<=now() OR limits.hits<$2 RETURNING hits`,
    [digest, limit, seconds],
  );
  return rows.length === 0;
}

export async function withWebChatAiBudget<T>(run: () => Promise<T>): Promise<T | undefined> {
  const id = randomUUID();
  try {
    const acquired = await withTransaction(async db => {
      await db.query("SELECT pg_advisory_xact_lock(4812303)");
      await db.query("DELETE FROM webchat_ai_leases WHERE expires_at<=now()");
      const result = await db.query(
        `INSERT INTO webchat_ai_leases (id,expires_at) SELECT $1,now()+interval '25 seconds'
         WHERE (SELECT count(*) FROM webchat_ai_leases) < 4 RETURNING id`, [id],
      );
      return Boolean(result.rowCount);
    });
    if (!acquired) return undefined;
  } catch {
    console.warn("[webchat] AI budget unavailable; using local replies");
    return undefined;
  }
  try {
    if (await isRateLimited("webchat:ai:global", 120, 600)) return undefined;
    return await run();
  } finally {
    await query("DELETE FROM webchat_ai_leases WHERE id=$1", [id]).catch(() => {
      console.warn("[webchat] Could not release AI lease; it will expire");
    });
  }
}
