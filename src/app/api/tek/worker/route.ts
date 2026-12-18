import { createHash, timingSafeEqual } from "node:crypto";
import { runWorker } from "@/lib/tek/jobs";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const secret = process.env.TEK_WORKER_SECRET?.trim();
  const incoming = request.headers.get("authorization") ?? "";
  const digest = (text: string) => createHash("sha256").update(text).digest();
  if (!secret || secret.length < 32 || !timingSafeEqual(digest(incoming),digest(`Bearer ${secret}`))) {
    return Response.json({ error:"Недоступно" },{ status:401 });
  }
  try {
    return Response.json(await runWorker());
  } catch {
    console.error("[tek] worker failed");
    return Response.json({ error:"Фоновая обработка недоступна" },{ status:503 });
  }
}
