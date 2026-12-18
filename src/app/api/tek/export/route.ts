import { tekRole } from "@/lib/tek/access";
import { csvCell, importFields } from "@/lib/tek/files";
import { tekFilters } from "@/lib/tek/filters";
import { isKind } from "@/lib/tek/model";
import { list } from "@/lib/tek/repository";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const role = await tekRole();
  if (!role?.owner) return new Response("Недоступно",{status:403});
  const params = new URL(request.url).searchParams;
  const kind = params.get("kind");
  if (!isKind(kind)) return new Response("Неизвестный реестр",{status:400});
  try {
    // Выгрузка ограничена по размеру. Полная резервная копия базы делается pg_dump.
    const limit=20000;
    const records = await list(kind,{...tekFilters(params,kind==="loads"||kind==="vehicles"),page:1},params.get("verified")==="1",limit+1);
    if (records.length>limit) return new Response("Уточните фильтры, найдено больше 20 000 записей.",{status:413});
    const fields = importFields(kind);
    const json = params.get("format")==="json";
    const body = json ? JSON.stringify(records.map(row=>({id:row.id,...row.data,name:row.name,state:row.state,verifiedAt:row.verified_at,
      createdAt:row.created_at,updatedAt:row.updated_at}))) :
      "\uFEFF" + [[...fields.map(field=>field.label),"ID","Статус","Проверено","Добавлено","Обновлено"], ...records.map(row=>[
        ...fields.map(field=>field.key==="name"?row.name:row.data[field.key]),row.id,row.state,row.verified_at?.toISOString(),
        row.created_at.toISOString(),row.updated_at.toISOString(),
      ])].map(row=>row.map(csvCell).join(";")).join("\r\n");
    return new Response(body,{headers:{"Content-Type":json?"application/json":"text/csv; charset=utf-8",
      "Content-Disposition":`attachment; filename="tek-${kind}.${json?"json":"csv"}"`,"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
  } catch {
    return new Response("Выгрузка временно недоступна",{status:503});
  }
}
