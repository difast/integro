import "server-only";
import { isDatabaseConfigured } from "@/lib/db";
import { notify } from "@/lib/notifications/service";
import { isRateLimited } from "@/lib/rate-limit";
import { smartCaptchaConfig, verifyRequestCaptcha } from "@/lib/smartcaptcha";
import { markError, markOk } from "./monitor";

async function captchaAlert(kind: "configuration" | "provider" | "rejections", message: string, seconds: number) {
  if (!isDatabaseConfigured() || await isRateLimited(`captcha:alert:${kind}`, 1, seconds)) return;
  await markError("site", `captcha_${kind}`, message);
  await notify({
    type: "processing_failed", channel: "site", title: "Защита сайта · SmartCaptcha",
    body: message, link: "/admin/sistema/zhurnal",
    dedupeKey: `captcha:${kind}:${Math.floor(Date.now() / (seconds * 1000))}`,
  });
}

export async function checkCaptchaConfiguration(): Promise<void> {
  const mode = smartCaptchaConfig().mode;
  if (mode === "incomplete") {
    await captchaAlert("configuration", "Ключи SmartCaptcha настроены не полностью. Приём заявок с сайта и из веб-чата приостановлен.", 3600);
  } else if (mode === "enabled") {
    await markOk("site", "captcha_configuration");
  }
}

export async function validateAndMonitorCaptcha(value: FormDataEntryValue | null) {
  const result = await verifyRequestCaptcha(value);
  await monitorCaptchaResult(result);
  return result;
}

export async function monitorCaptchaResult(result: "ok" | "invalid" | "unavailable"): Promise<void> {
  if (process.env.NODE_ENV !== "production" || !isDatabaseConfigured() || result === "ok") return;
  try {
    if (result === "unavailable") {
      if (smartCaptchaConfig().mode === "incomplete") await checkCaptchaConfiguration();
      else await captchaAlert("provider", "Серверная проверка SmartCaptcha временно недоступна.", 900);
    } else if (await isRateLimited("captcha:rejected", 20, 600)) {
      await captchaAlert("rejections", "За 10 минут отклонено более 20 проверок SmartCaptcha. Проверьте журнал и динамику отправок.", 1800);
    }
  } catch {
    console.warn("[captcha] monitoring unavailable");
  }
}
