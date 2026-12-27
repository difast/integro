import { company } from "@/config/company";
import { getPublicClientIp } from "@/lib/client-ip";
import { describeDbError } from "@/lib/db";
import { monitorCaptchaResult } from "@/lib/ops/captcha";
import { markError, markOk } from "@/lib/ops/monitor";
import { isRateLimited } from "@/lib/rate-limit";
import { isAcceptableWrite, json, readSessionToken, writeSessionToken } from "@/lib/webchat/http";
import { postVisitorMessage, WebLeadCaptchaError, WEBCHAT_MESSAGE_MAX } from "@/lib/webchat/service";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16 * 1024;

async function readMessageBody(request: Request): Promise<string | null> {
  if (!request.body || Number(request.headers.get("content-length")) > MAX_BODY_BYTES) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

/** Сообщение посетителя онлайн-чата. Ответ 200 — только после сохранения в базе. */
export async function POST(request: Request) {
  if (!isAcceptableWrite(request)) return json({ error: "forbidden" }, 403);
  let body: { text?: unknown; key?: unknown; consent?: unknown; source?: unknown; captchaToken?: unknown };
  try {
    const raw = await readMessageBody(request);
    if (raw === null) return json({ error: "too_long" }, 413);
    body = JSON.parse(raw);
    if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: "invalid" }, 400);
  } catch {
    return json({ error: "invalid" }, 400);
  }
  const text = typeof body.text === "string" ? body.text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim() : "";
  if (!text) return json({ error: "empty" }, 400);
  if (text.length > WEBCHAT_MESSAGE_MAX) return json({ error: "too_long", max: WEBCHAT_MESSAGE_MAX }, 400);
  if (typeof body.key !== "string") return json({ error: "invalid" }, 400);
  const source = typeof body.source === "string" && /^\/[\w\-./]{0,150}$/.test(body.source) ? body.source : null;

  try {
    const ip = await getPublicClientIp();
    const token = await readSessionToken();
    if (await isRateLimited("webchat:all:messages", 600, 300) ||
        (ip && await isRateLimited(`webchat:msg:${ip}`, 60))) {
      return json({ error: "rate_limited" }, 429, { "Retry-After": "120" });
    }
    const result = await postVisitorMessage({
      token,
      text,
      key: body.key,
      consent: body.consent === true,
      consentRevision: company.legalRevisionDate,
      source,
      allowNewDialog: async () => !(await isRateLimited("webchat:all:new", 120, 300) ||
        (ip && await isRateLimited(`webchat:new:${ip}`, 20))),
      captchaToken: typeof body.captchaToken === "string" ? body.captchaToken : undefined,
    });
    if (!result.ok) {
      if (result.reason === "rate_limited") return json({ error: result.reason }, 429, { "Retry-After": "300" });
      return json({ error: result.reason }, result.reason === "consent" ? 400 : 409);
    }
    // Новый диалог — новая cookie; в существующем срок cookie продлевается вместе со сроком сессии в базе.
    const sessionToken = result.token ?? token;
    if (sessionToken) await writeSessionToken(sessionToken);
    await markOk("web", "visitor_message");
    return json({ message: result.message, duplicate: result.duplicate, reply: result.reply, canSubmit: result.canSubmit });
  } catch (error) {
    if (error instanceof WebLeadCaptchaError) {
      await monitorCaptchaResult(error.reason === "captcha_required" ? "invalid" : "unavailable");
      return json({ error: error.reason }, error.reason === "captcha_required" ? 422 : 503);
    }
    const text = describeDbError(error);
    console.error("[webchat] message failed:", text);
    await markError("web", "visitor_message", text);
    return json({ error: "unavailable" }, 503);
  }
}
