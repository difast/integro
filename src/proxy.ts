import { NextResponse, type NextRequest } from "next/server";
import { removeLegacyServiceQuery } from "@/config/legacy-service-urls";

export function proxy(request: NextRequest) {
  const url = request.nextUrl.clone();
  return removeLegacyServiceQuery(url.searchParams) ? NextResponse.redirect(url, 308) : NextResponse.next();
}

export const config = {
  matcher: [{ source: "/:path*", has: [{ type: "query", key: "usluga" }] }],
};
