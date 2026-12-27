import { isSameOrigin, noStore } from "@/lib/admin/origin";
import { renewAdminDevice } from "@/lib/admin/auth";

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return new Response(null, { status:403, headers:noStore });
  return new Response(null, { status:await renewAdminDevice() ? 204 : 401, headers:noStore });
}
