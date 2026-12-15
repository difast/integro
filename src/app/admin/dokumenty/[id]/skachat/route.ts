import { type NextRequest, NextResponse } from "next/server";
import { requireAdminPage } from "@/lib/admin/auth";
import { getDocumentLink } from "@/lib/admin/document-links";

const downloadHosts = new Set(["downloader.disk.yandex.ru", "downloader.disk.yandex.com", "downloader.disk.yandex.net"]);

async function publicDownloadUrl(diskUrl: URL): Promise<string | null> {
  if (!/^\/[di]\/[^/]+\/?$/.test(diskUrl.pathname)) return null;
  const api = new URL("https://cloud-api.yandex.net/v1/disk/public/resources/download");
  api.searchParams.set("public_key", diskUrl.href);

  try {
    const response = await fetch(api, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(4000) });
    if (!response.ok) return null;
    const { href } = await response.json();
    if (typeof href !== "string") return null;
    const url = new URL(href);
    if (url.protocol !== "https:" || !downloadHosts.has(url.hostname) || url.username || url.password || url.port) return null;
    return url.href;
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  await requireAdminPage();
  const { id } = await params;
  const document = await getDocumentLink(id);
  const target = document?.url
    ? (await publicDownloadUrl(new URL(document.url))) ?? document.url
    : new URL("/admin/dokumenty", request.url);
  return NextResponse.redirect(target, { headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
}
