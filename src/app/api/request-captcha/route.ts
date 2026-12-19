import { smartCaptchaConfig } from "@/lib/smartcaptcha";

export const dynamic = "force-dynamic";

export function GET() {
  const config = smartCaptchaConfig();
  const headers = { "Cache-Control": "no-store" };
  if (config.mode === "incomplete") return Response.json({}, { status: 503, headers });
  return Response.json({ siteKey: config.mode === "enabled" ? config.siteKey : null }, { headers });
}
