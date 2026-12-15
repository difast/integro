import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { removeLegacyServiceQuery } from "@/config/legacy-service-urls";

export function proxy(request: NextRequest) {
  const url = request.nextUrl.clone();
  if (removeLegacyServiceQuery(url.searchParams)) return NextResponse.redirect(url, 308);

  if (process.env.NODE_ENV !== "production" || (url.pathname !== "/admin" && !url.pathname.startsWith("/admin/"))) {
    return NextResponse.next();
  }

  const nonce = randomBytes(16).toString("base64");
  const policy = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
  ].join("; ");

  // Next.js использует nonce из заголовка запроса для скриптов при рендеринге HTML.
  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

export const config = {
  matcher: ["/admin/:path*", { source: "/:path*", has: [{ type: "query", key: "usluga" }] }],
};
