import "server-only";
import { getSiteUrl } from "@/lib/site";

type CaptchaConfig = { mode: "enabled"; siteKey: string; secret: string } | { mode: "disabled" | "incomplete" };

export function smartCaptchaConfig(): CaptchaConfig {
  const siteKey = process.env.SMARTCAPTCHA_SITE_KEY?.trim();
  const secret = process.env.SMARTCAPTCHA_SERVER_KEY?.trim();
  if (siteKey && secret) return { mode: "enabled", siteKey, secret } as const;
  return { mode: siteKey || secret || process.env.NODE_ENV === "production" ? "incomplete" : "disabled" } as const;
}

export async function verifyRequestCaptcha(value: FormDataEntryValue | null): Promise<"ok" | "invalid" | "unavailable"> {
  const config = smartCaptchaConfig();
  if (config.mode !== "enabled") return config.mode === "disabled" ? "ok" : "unavailable";
  if (typeof value !== "string" || !value.trim() || value.length > 8192) return "invalid";

  try {
    const site = getSiteUrl();
    if (!site) return "unavailable";
    const expected = new URL(site).host.toLowerCase().replace(/^www\./, "");
    const response = await fetch("https://smartcaptcha.cloud.yandex.ru/validate", {
      method: "POST",
      body: new URLSearchParams({ secret: config.secret, token: value }),
      signal: AbortSignal.timeout(5000),
      redirect: "error",
      cache: "no-store",
    });
    if (!response.ok) return "unavailable";
    const data: { status?: unknown; host?: unknown } | null = await response.json();
    if (data?.status === "failed") return "invalid";
    if (data?.status !== "ok" || typeof data.host !== "string" || !data.host) return "unavailable";
    return data.host.toLowerCase().replace(/^www\./, "") === expected ? "ok" : "invalid";
  } catch {
    return "unavailable";
  }
}
