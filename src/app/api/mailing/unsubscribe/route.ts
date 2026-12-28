import { unsubscribeMailing } from "@/lib/mailing/repository";
import { isUuid } from "@/lib/requests/repository";

export async function POST(request: Request) {
  const token = new URL(request.url).searchParams.get("token");
  const data = await request.formData().catch(() => null);
  if (!isUuid(token) || data?.get("List-Unsubscribe") !== "One-Click") return new Response(null, { status: 400 });
  try {
    const found = await unsubscribeMailing(token);
    return new Response(null, { status: found ? 204 : 404 });
  } catch {
    return new Response(null, { status: 503 });
  }
}
