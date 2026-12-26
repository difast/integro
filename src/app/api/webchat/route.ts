import { getPublicClientIp } from "@/lib/client-ip";
import { describeDbError } from "@/lib/db";
import { isRateLimited } from "@/lib/rate-limit";
import { isGigaChatConfigured } from "@/lib/webchat/gigachat";
import { json, readSessionToken } from "@/lib/webchat/http";
import { findSession, getVisitorUpdates } from "@/lib/webchat/service";

export const dynamic = "force-dynamic";

const ID_RE = /^\d{1,18}$/;

/**
 * Обновления виджета онлайн-чата. Диалог определяется только по cookie сессии; без неё — { dialog: false }.
 * ?after=<id>&since=<время> — новые сообщения; ?before=<id> — более ранние; без параметров — последние.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const after = url.searchParams.get("after");
  const before = url.searchParams.get("before");
  const sinceRaw = url.searchParams.get("since");
  const since = sinceRaw && !Number.isNaN(Date.parse(sinceRaw)) ? new Date(sinceRaw).toISOString() : null;
  try {
    const ip = await getPublicClientIp();
    if (await isRateLimited("webchat:all:poll", 12000, 60) ||
        (ip && await isRateLimited(`webchat:poll:${ip}`, 2000))) {
      return json({ error: "rate_limited" }, 429, { "Retry-After": "60" });
    }
    const session = await findSession(await readSessionToken());
    const automated = isGigaChatConfigured();
    if (!session) return json({ dialog: false, automated });
    const updates = await getVisitorUpdates(session, {
      after: after && ID_RE.test(after) ? after : null,
      before: before && ID_RE.test(before) ? before : null,
      since,
    });
    return json({ dialog: true, automated, ...updates });
  } catch (error) {
    console.error("[webchat] updates failed:", describeDbError(error));
    return json({ error: "unavailable" }, 503);
  }
}
