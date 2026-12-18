import "server-only";
import osmMoscow from "../../../data/tek/osm-moscow.json";
import { day, isKind, publicUrl, type Kind } from "./model";

export type Source = { id: string; code: string; label: string; adapter: "import" | "feed" | "telegram" | "snapshot"; interval_minutes: number;
  enabled: boolean; next_run: Date; cursor: string | null; failures: number; channels: string[] };
export type Collected = { kind: Kind; raw: Record<string, unknown>; externalId?: string; url?: string };
export type CollectedBatch = { rows: Collected[]; cursor?: string; errors: number; more?: boolean };
export const sourceInfo: Record<string,{ docs: string; minimum: number; access: string }> = {
  telegram: { docs:"https://core.telegram.org/bots/api#getupdates", minimum:5, access:"Отдельный токен бота и разрешение владельцев каналов. Bot API получает новые публикации доступных боту каналов." },
  ati_loads: { docs:"https://ati.su/", minimum:10, access:"Доступ к API грузов и условия тарифа подтверждаются ATI.SU. Подключается через согласованную выгрузку." },
  ati_trucks: { docs:"https://trucks.ati.su/", minimum:10, access:"Доступ к API транспорта и условия тарифа подтверждаются ATI.SU. Подключается через согласованную выгрузку." },
  avito: { docs:"https://developers.avito.ru/", minimum:60, access:"API для разрешённых операций аккаунта. Доступ к массовому экспорту чужих объявлений не подтверждён." },
  eis: { docs:"https://zakupki.gov.ru/", minimum:180, access:"Используйте официальный разрешённый набор или выгрузку ЕИС. Подключение к закрытым сервисам требует согласования." },
  b2b: { docs:"https://www.b2b-center.ru/", minimum:180, access:"Разрешённая выгрузка или договорный API. Тариф и права доступа уточняются у площадки." },
  gis: { docs:"https://docs.2gis.com/ru/api/search/places/overview", minimum:1440, access:"Places API требует ключа и подходящей лицензии на хранение данных. Тариф подтверждает 2ГИС." },
  yandex: { docs:"https://yandex.ru/maps-api/products/geosearch-api", minimum:1440, access:"API Поиска по организациям требует ключа. Для накопительной базы нужны подходящие лицензионные права." },
  rusprofile: { docs:"https://www.rusprofile.ru/", minimum:1440, access:"Разрешённый экспорт или договорный доступ. Обход защиты сайта исключён." },
  compass: { docs:"https://kontur.ru/compass", minimum:1440, access:"Лицензионная выгрузка по подписке. Права на регулярный импорт уточняются в договоре." },
  fns: { docs:"https://www.nalog.gov.ru/opendata/", minimum:10080, access:"Открытые наборы ФНС. Импорт CSV/XLSX/JSON после преобразования исходного формата." },
  forwarders: { docs:"https://rostransnadzor.gov.ru/", minimum:10080, access:"Публичные сведения реестра. Возможность регулярной выгрузки уточняется у оператора." },
  catalog: { docs:"", minimum:1440, access:"Корпоративные и отраслевые каталоги, которые прямо разрешают выгрузку и хранение." },
  osm_moscow: { docs:"https://www.openstreetmap.org/copyright", minimum:5, access:`© OpenStreetMap contributors, ODbL. Снимок от ${osmMoscow.date}. Записи о компаниях и объектах требуют проверки.` },
  manual: { docs:"", minimum:1440, access:"Ручной ввод и импорт файлов." },
};

function feeds() {
  try {
    const parsed: unknown = JSON.parse(process.env.TEK_FEEDS_JSON ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string,unknown> : {};
  } catch { return {}; }
}
function feedUrl(code: string) {
  const config = feeds();
  const candidate = Object.hasOwn(config,code) ? config[code] : undefined;
  if (typeof candidate !== "string" || !candidate.startsWith("https://")) return "";
  const value = publicUrl(candidate);
  if (!value) return "";
  const { hostname } = new URL(value);
  if (!hostname.includes(".") || /^(?:\d+\.){3}\d+$/.test(hostname) || /\.(?:localhost|local|internal|test)$/i.test(hostname)) return "";
  return value;
}
function telegramToken() {
  const value = process.env.TEK_TELEGRAM_BOT_TOKEN?.trim() ?? "";
  return /^\d+:[A-Za-z0-9_-]{20,}$/.test(value) && value !== process.env.TELEGRAM_BOT_TOKEN?.trim() ? value : "";
}
export function adapterStatus(source: Source) {
  if (source.adapter === "import") return "Импорт файлов";
  if (source.adapter === "snapshot") return source.cursor === osmMoscow.date ? "Снимок загружен" : "Снимок готов к загрузке";
  if (source.adapter === "telegram") return !telegramToken() ? "Нужен отдельный токен" : source.channels.length ? "Настроен" : "Добавьте каналы";
  return feedUrl(source.code) ? "Настроена разрешённая лента" : "Импорт файлов · лента не настроена";
}
export function canRun(source: Source) {
  if (source.adapter === "snapshot") return source.code === "osm_moscow" && source.cursor !== osmMoscow.date;
  return source.adapter === "telegram" ? Boolean(telegramToken() && source.channels.length) : source.adapter === "feed" && Boolean(feedUrl(source.code));
}

export class AdapterError extends Error {
  constructor(message: string, public retryAfter = 0) { super(message); }
}
async function getJson(url: string, authorization?: string) {
  let response: Response;
  try {
    response = await fetch(url,{ redirect:"error", cache:"no-store", signal:AbortSignal.timeout(8000),
      headers:{ Accept:"application/json", ...(authorization ? { Authorization:`Bearer ${authorization}` } : {}) } });
  } catch { throw new AdapterError("Источник недоступен или ответил перенаправлением."); }
  if (!response.ok) {
    const retry = response.headers.get("retry-after") ?? "";
    const seconds = /^\d+$/.test(retry) ? Number(retry) : Math.ceil((Date.parse(retry)-Date.now())/1000) || 0;
    throw new AdapterError(`Источник вернул HTTP ${response.status}.`, Math.max(0,seconds));
  }
  if (!response.body) throw new AdapterError("Пустой ответ источника.");
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value,done } = await reader.read();
      if (done) break;
      if (!value) continue;
      size += value.length;
      if (size>1_000_000) throw new AdapterError("Ответ превышает 1 МБ.");
      parts.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  try { return JSON.parse(Buffer.concat(parts).toString("utf-8")) as unknown; }
  catch { throw new AdapterError("Источник должен вернуть JSON."); }
}
const object = (value: unknown): value is Record<string,unknown> => Boolean(value && typeof value==="object" && !Array.isArray(value));

export function parseAnnouncement(message: string): { kind: Kind; raw: Record<string,unknown> } | null {
  const kind = /(?:^|\n)\s*(?:свободн\p{L}*\s+(?:машин\p{L}*|транспорт)|машина свободна|свободен транспорт)/iu.test(message) ? "vehicles"
    : /(?:^|\n)\s*(?:груз\s*[:—-]|ищу (?:машину|транспорт)|требуется (?:машина|транспорт)|заявка на перевозку)/iu.test(message) ? "loads" : null;
  if (!kind) return null;
  const routes = /(?:^|\n)\s*(?:маршрут:\s*)?([\p{L} .-]{2,60})\s*(?:→|->|➝|➡️?)\s*([\p{L} .-]{2,60})(?:\n|$)/iu.exec(message);
  const date = /(?:погрузка|освобождение|свободен с|дата)\s*[:—-]?\s*(20\d{2}-\d{2}-\d{2})/iu.exec(message)?.[1] ?? "";
  const weight = /(?:^|\s)(\d{1,2}(?:[.,]\d{1,2})?)\s*(?:тонн[а-я]*|т)(?![а-я])/iu.exec(message)?.[1];
  const volume = /(?:^|\s)(\d{1,3}(?:[.,]\d{1,2})?)\s*м[³3]/iu.exec(message)?.[1];
  const rate = /(?:ставка|цена)\s*[:—-]?\s*(\d[\d \u00a0]{0,10}(?:[.,]\d{1,2})?)\s*(?:₽|руб)/iu.exec(message)?.[1];
  const cargo = /(?:^|\n)\s*тип груза\s*:\s*([^\r\n]{1,100})/iu.exec(message)?.[1];
  const body = /рефрижератор/iu.test(message) ? "reefer" : /(?:^|\s)тент(?![а-я])/iu.test(message) ? "tilt" : /фургон/iu.test(message) ? "box" : undefined;
  const from = routes?.[1]?.trim() ?? /(?:^|\n)\s*(?:откуда|местоположение)\s*:\s*([\p{L} .-]{2,60})/iu.exec(message)?.[1]?.trim();
  const to = routes?.[2]?.trim() ?? /(?:^|\n)\s*куда\s*:\s*([\p{L} .-]{2,60})/iu.exec(message)?.[1]?.trim();
  if (!from || (kind === "loads" && !to)) return null;
  return { kind, raw:{ name:kind === "loads" ? `${from} → ${to}` : `Свободный транспорт · ${from}`,
    from,to,[kind==="loads"?"pickup":"available"]:day(date)?date:"",tons:weight,volume,rate:rate?.trim(),body,cargo } };
}

async function collectTelegram(source: Source): Promise<CollectedBatch> {
  const token = telegramToken();
  if (!token) throw new AdapterError("Нужен отдельный токен Telegram.");
  const params = new URLSearchParams({ limit:"100", timeout:"0", allowed_updates:JSON.stringify(["channel_post","edited_channel_post"]) });
  if (source.cursor) params.set("offset",source.cursor);
  const reply = await getJson(`https://api.telegram.org/bot${token}/getUpdates?${params}`);
  if (!object(reply) || reply.ok !== true || !Array.isArray(reply.result)) throw new AdapterError("Bot API не вернул список обновлений.");
  const rows: Collected[] = [];
  let offset = Number(source.cursor ?? 0);
  let errors = 0;
  for (const update of reply.result) {
    if (!object(update)) continue;
    if (typeof update.update_id === "number") offset = Math.max(offset,update.update_id+1);
    const post = update.channel_post ?? update.edited_channel_post;
    if (!object(post) || !object(post.chat) || post.chat.type !== "channel" || typeof post.chat.username !== "string" || typeof post.message_id !== "number") continue;
    const channel = post.chat.username.toLowerCase();
    if (!source.channels.includes(channel)) continue;
    const content = post.text ?? post.caption;
    if (typeof content !== "string") continue;
    const parsed = parseAnnouncement(content);
    if (!parsed) { errors++; continue; }
    const url = `https://t.me/${channel}/${post.message_id}`;
    if (typeof post.date === "number") parsed.raw.published = new Date(post.date*1000).toISOString();
    rows.push({ ...parsed,externalId:`${channel}/${post.message_id}`,url });
  }
  return { rows,cursor:String(offset),errors };
}

async function collectFeed(source: Source): Promise<CollectedBatch> {
  const url = feedUrl(source.code);
  if (!url) throw new AdapterError("Нет разрешённой ленты JSON.");
  const reply = await getJson(url, process.env[`TEK_FEED_TOKEN_${source.code.toUpperCase()}`]?.trim());
  if (!Array.isArray(reply) || reply.length > 1000) throw new AdapterError("Лента должна содержать массив из максимум 1000 записей.");
  const rows: Collected[] = [];
  let errors = 0;
  for (const entry of reply) {
    if (!object(entry) || !isKind(entry.kind) || !object(entry.data)) { errors++; continue; }
    const url = typeof entry.url === "string" ? publicUrl(entry.url).slice(0,500) : "";
    const externalId = typeof entry.id === "string" ? entry.id.trim().slice(0,200) : undefined;
    if (!url && !externalId) { errors++; continue; }
    const raw = { ...entry.data };
    // Внешние ленты могут передавать корпоративные реквизиты, проверку проводит сотрудник.
    for (const key of ["contact","position","contactBasis","documents","counterpartyCheck","relationship","insurance"]) delete raw[key];
    rows.push({ kind:entry.kind,raw,externalId,url });
  }
  return { rows,errors };
}

export async function collect(source: Source): Promise<CollectedBatch> {
  if (!canRun(source)) throw new AdapterError("Подключение не настроено.");
  if (source.adapter === "snapshot") {
    const prefix = `${osmMoscow.date}:`;
    const offset = source.cursor?.startsWith(prefix) ? Number(source.cursor.slice(prefix.length)) : 0;
    const items = osmMoscow.rows.slice(offset, offset+200);
    const rows = items.flatMap(({ kind, data, id, url }) =>
      isKind(kind) ? [{ kind, raw:data, externalId:id, url }] : []);
    const next = offset+items.length;
    const more = next<osmMoscow.rows.length;
    return { rows,cursor:more?`${prefix}${next}`:osmMoscow.date,errors:items.length-rows.length,more };
  }
  return source.adapter === "telegram" ? collectTelegram(source) : collectFeed(source);
}

export async function checkSource(source: Source) {
  if (source.adapter === "snapshot") return `Снимок от ${osmMoscow.date}. Исходных объектов ${osmMoscow.rows.length}.`;
  if (!canRun(source)) throw new AdapterError("Подключение не настроено.");
  if (source.adapter === "telegram") {
    const result = await getJson(`https://api.telegram.org/bot${telegramToken()}/getMe`);
    if (!object(result) || result.ok !== true) throw new AdapterError("Bot API не подтвердил токен.");
    return "Bot API отвечает. Права на каналы проверяются по входящим публикациям.";
  }
  const { rows,errors } = await collectFeed(source);
  return `Лента ответила. Записей ${rows.length}, некорректных ${errors}.`;
}
