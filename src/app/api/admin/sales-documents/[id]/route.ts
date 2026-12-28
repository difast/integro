import { randomUUID } from "node:crypto";
import { getAdminAccount } from "@/lib/admin/auth";
import { isSameOrigin, noStore } from "@/lib/admin/origin";
import { describeDbError, query, withTransaction } from "@/lib/db";
import { isUuid } from "@/lib/requests/repository";
import { logSalesEvent } from "@/lib/sales-workflow/repository";

const maxBytes = 5 * 1024 * 1024;
const error = (message: string, status: number) => Response.json({ message }, { status, headers: noStore });

async function readPdf(request: Request): Promise<Buffer | null> {
  if (!request.body || Number(request.headers.get("content-length") ?? 0) > maxBytes) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const pdf = Buffer.concat(chunks, bytes);
  return pdf.subarray(0, 5).toString("ascii") === "%PDF-" ? pdf : null;
}

export async function POST(request: Request, { params }: { params: Promise<{id: string}> }) {
  if (!isSameOrigin(request)) return error("Запрос с другого сайта.", 403);
  const actor = await getAdminAccount();
  if (!actor) return error("Войдите в CRM.", 401);
  if (actor !== "primary") return error("Раздел доступен только руководителю.", 403);
  const { id } = await params;
  if (!isUuid(id)) return error("Сделка не найдена.", 404);
  if (request.headers.get("content-type") !== "application/pdf") return error("Можно загрузить только PDF.", 415);
  try {
    const name = decodeURIComponent(request.headers.get("x-document-name") ?? "");
    if (!/^[\p{L}\p{N} ._()\-]{1,150}\.pdf$/iu.test(name)) return error("Проверьте имя PDF.", 400);
    const [deal] = await query("SELECT 1 FROM sales_deals WHERE request_id=$1 AND ($2='primary' OR $2 IN (responsible,coordinator))", [id,actor]);
    if (!deal) return error("Сделка недоступна.", 404);
    const pdf = await readPdf(request);
    if (!pdf) return error("Нужен корректный PDF размером до 5 МБ.", 400);
    const result = await withTransaction(async db => {
      const found = await db.query(`SELECT 1 FROM sales_deals
        WHERE request_id=$1 AND ($2='primary' OR $2 IN (responsible,coordinator)) FOR UPDATE`, [id,actor]);
      if (!found.rowCount) return "missing";
      const { count } = (await db.query<{ count: number }>("SELECT count(*)::int FROM sales_documents WHERE request_id=$1", [id])).rows[0]!;
      if (count >= 15) return "limit";
      await db.query("INSERT INTO sales_documents (id,request_id,name,content) VALUES ($1,$2,$3,$4)", [randomUUID(),id,name,pdf]);
      await logSalesEvent(db,id,actor,"document","Сохранён внутренний PDF.");
      return "ok";
    });
    if (result === "limit") return error("К одной сделке можно приложить до 15 PDF.", 400);
    return result === "ok" ? Response.json({ message: "Документ сохранён." }, { status: 201, headers: noStore }) : error("Сделка недоступна.", 404);
  } catch (cause) {
    if (cause instanceof URIError) return error("Проверьте имя PDF.", 400);
    console.error("[sales] upload failed:", describeDbError(cause));
    return error("Документ не сохранён.", 500);
  }
}

export async function GET(_request: Request, { params }: { params: Promise<{id: string}> }) {
  const actor = await getAdminAccount();
  if (!actor) return error("Войдите в CRM.", 401);
  if (actor !== "primary") return error("Раздел доступен только руководителю.", 403);
  const { id } = await params;
  if (!isUuid(id)) return error("Документ не найден.", 404);
  const [doc] = await query<{ name: string; content: Buffer }>(`SELECT f.name,f.content FROM sales_documents f
    JOIN sales_deals d USING(request_id) WHERE f.id=$1 AND ($2='primary' OR $2 IN (d.responsible,d.coordinator))`, [id,actor]);
  if (!doc) return error("Документ не найден.", 404);
  const filename = encodeURIComponent(doc.name).replace(/['()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  return new Response(new Uint8Array(doc.content), { headers: {
    ...noStore, "Content-Type": "application/pdf", "X-Content-Type-Options": "nosniff",
    "Content-Disposition": `attachment; filename="document.pdf"; filename*=UTF-8''${filename}`,
  } });
}
