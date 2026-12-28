import { randomUUID } from "node:crypto";
import { getAdminAccount } from "@/lib/admin/auth";
import { isSameOrigin, noStore } from "@/lib/admin/origin";
import { describeDbError, query, withTransaction } from "@/lib/db";
import { isUuid } from "@/lib/requests/repository";
import { documentKinds } from "@/lib/tax-calendar/model";

const limit = 5 * 1024 * 1024;
const result = (message: string, status: number) => Response.json({ message }, { status, headers: noStore });

async function readFile(request: Request): Promise<Buffer | null> {
  if (!request.body || Number(request.headers.get("content-length")) > limit) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return size ? Buffer.concat(chunks, size) : null;
}

const filenameValid = /^[^/\\\p{C}]{1,150}\.(pdf|xml|zip)$/iu;
function validContent(name: string, content: Buffer): boolean {
  const extension = name.split(".").at(-1)?.toLowerCase();
  if (extension === "pdf") return content.subarray(0, 5).toString("ascii") === "%PDF-";
  if (extension === "zip") return /^504b(0304|0506)/.test(content.subarray(0,4).toString("hex"));
  if (extension === "xml") {
    const utf16 = content[0] === 0xff && content[1] === 0xfe;
    const prefix = content.subarray(0, 100).toString(utf16 ? "utf16le" : "utf8").trimStart();
    return /^<(?:\?xml\b|[\p{L}_:])/iu.test(prefix);
  }
  return false;
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isSameOrigin(request)) return result("Запрос с другого сайта.", 403);
  const actor = await getAdminAccount();
  if (!actor) return result("Войдите в CRM.", 401);
  if (actor !== "primary") return result("Раздел доступен только руководителю.", 403);
  const { id } = await params;
  if (!/^[a-z0-9_:.-]{1,100}$/.test(id)) return result("Обязательство не найдено.", 404);
  const kind = request.headers.get("x-document-kind") ?? "";
  if (!Object.hasOwn(documentKinds, kind)) return result("Выберите тип документа.", 400);
  try {
    const name = decodeURIComponent(request.headers.get("x-document-name") ?? "");
    if (!filenameValid.test(name)) return result("Проверьте название и формат файла. Поддерживаются PDF, XML и ZIP.", 400);
    const content = await readFile(request);
    if (!content || !validContent(name, content)) return result("Проверьте формат файла и размер до 5 МБ.", 400);
    const saved = await withTransaction(async db => {
      const found = await db.query("SELECT 1 FROM tax_obligations WHERE id=$1 FOR UPDATE", [id]);
      if (!found.rowCount) return result("Обязательство не найдено.", 404);
      const { rows } = await db.query<{ count: number }>("SELECT count(*)::int AS count FROM tax_documents WHERE obligation_id=$1", [id]);
      if (rows[0]!.count >= 20) return result("Можно прикрепить до 20 файлов на одно обязательство.", 400);
      await db.query("INSERT INTO tax_documents (id,obligation_id,kind,name,content,actor) VALUES ($1,$2,$3,$4,$5,$6)",
        [randomUUID(),id,kind,name,content,actor]);
      return result("Документ прикреплён.", 201);
    });
    return saved;
  } catch (error) {
    if (error instanceof URIError) return result("Проверьте название файла.", 400);
    console.error("[tax] upload:", describeDbError(error));
    return result("Документ не сохранён.", 500);
  }
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await getAdminAccount();
  if (!actor) return result("Войдите в CRM.", 401);
  if (actor !== "primary") return result("Раздел доступен только руководителю.", 403);
  const { id } = await params;
  if (!isUuid(id)) return result("Документ не найден.", 404);
  const [file] = await query<{ name: string; content: Buffer }>("SELECT name,content FROM tax_documents WHERE id=$1", [id]);
  if (!file) return result("Документ не найден.", 404);
  const encoded = encodeURIComponent(file.name).replace(/['()*]/g, character => "%" + character.charCodeAt(0).toString(16).toUpperCase());
  return new Response(new Uint8Array(file.content), {
    headers: { ...noStore, "Content-Type": "application/octet-stream", "X-Content-Type-Options": "nosniff",
      "Content-Disposition": `attachment; filename*=UTF-8''${encoded}` },
  });
}
