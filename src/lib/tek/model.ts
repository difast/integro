export const tekSections = {
  dashboard: "Дашборд", customers: "База заказчиков", carriers: "База перевозчиков",
  verified: "Проверенные перевозчики", loads: "Биржа грузов", vehicles: "Свободный транспорт",
  market: "Аналитика рынка", parsers: "Управление парсерами",
  settings: "Настройки и интеграции", events: "Журнал событий",
} as const;
export const kinds = ["customers", "carriers", "loads", "vehicles"] as const;
export type Kind = typeof kinds[number];
export type Data = Record<string, string>;
export const isKind = (value: unknown): value is Kind => kinds.some(kind => kind === value);
export const isId = (value: string) => /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value);
export const statusLabels = { review: "Требует проверки", current: "Актуально", archived: "Архив" } as const;
export type Status = keyof typeof statusLabels;
export const territories = ["Москва", "Московская область"];
export const industries = {
  manufacturing: ["Заводы и производство", 1500],
  wholesale: ["Оптовые поставщики", 1200],
  building: ["Строительные материалы", 1000],
  food: ["Продукты питания", 700],
  equipment: ["Оборудование", 600],
  furniture: ["Мебельное производство", 500],
  ecommerce: ["Интернет-магазины", 300],
  other: ["Прочие предприятия", 200],
} as const;
export const fleetClasses = {
  tilt20: ["Фуры 20 т, тент", 250], reefer20: ["Фуры 20 т, рефрижератор", 50],
  truck10: ["Грузовики 10 т", 70], truck5: ["Грузовики 5 т", 80], light: ["Малотоннажные (от 1,5 т)", 50],
} as const;
export const bodies = { tilt: "Тент", reefer: "Рефрижератор", box: "Фургон", open: "Борт", other: "Другой" };
export const tones = { review: "bg-mist text-ink", current: "bg-mist text-success", archived: "bg-mist text-muted" };
export const connectionLabels = { lead: "Потенциальный", contacted: "Связались", active: "Активный", closed: "Закрыт" };
export type Field = { key: string; label: string; type?: "decimal" | "date" | "url" | "long"; options?: Record<string, string> };

const company: Field[] = [
  { key: "inn", label: "ИНН" }, { key: "ogrn", label: "ОГРН / ОГРНИП" }, { key: "region", label: "Регион" },
  { key: "city", label: "Город" }, { key: "address", label: "Адрес" }, { key: "website", label: "Официальный сайт", type: "url" },
  { key: "phones", label: "Корпоративные телефоны" }, { key: "email", label: "Корпоративная почта" },
];
const source = { key: "sourceUrl", label: "Прямая ссылка на источник", type: "url" } as const;
const origin = { key: "from", label: "Пункт отправления" } as const;
const destination = { key: "to", label: "Пункт назначения" } as const;
const body = { key: "body", label: "Тип кузова", options: bodies } as const;
const tons = { key: "tons", label: "Вес / грузоподъёмность, т", type: "decimal" } as const;
const capacity = { key: "volume", label: "Объём, м³", type: "decimal" } as const;
const payment = { key: "payment", label: "Условия оплаты" } as const;
const delay = { key: "delay", label: "Отсрочка платежа, дней", type: "decimal" } as const;
const contactBasis = { key: "contactBasis", label: "Основание обработки персонального контакта" } as const;
const comments = { key: "notes", label: "Комментарии", type: "long" } as const;
export const fields: Record<Kind, Field[]> = {
  customers: [
    ...company, { key: "kpp", label: "КПП" }, { key: "legalForm", label: "Организационно-правовая форма" },
    { key: "okved", label: "Основной ОКВЭД" }, { key: "otherOkved", label: "Дополнительные ОКВЭД" },
    { key: "industry", label: "Отрасль", options: Object.fromEntries(Object.entries(industries).map(([key, [label]]) => [key, label])) },
    { key: "contact", label: "Ответственное лицо" }, { key: "position", label: "Должность" }, contactBasis,
    { key: "revenue", label: "Годовая выручка, ₽", type: "decimal" }, { key: "needs", label: "Потребность в перевозках", type: "long" },
    { key: "cargo", label: "Типы грузов" }, { key: "routes", label: "Предпочтительные маршруты" },
    { key: "relationship", label: "Взаимодействие", options: connectionLabels }, { key: "manager", label: "Ответственный менеджер" },
    source, comments,
  ],
  carriers: [
    ...company, { key: "ati", label: "Профиль ATI.SU", type: "url" },
    { key: "counterparty", label: "Тип контрагента", options: { carrier: "Перевозчик", forwarder: "Экспедитор", intermediary: "Посредник" } },
    { key: "ownFleet", label: "Собственный транспорт", options: { yes: "Есть", no: "Нет" } },
    { key: "vehicles", label: "Транспортных средств", type: "decimal" },
    { key: "fleet", label: "Классы транспорта" },
    { key: "primaryFleet", label: "Основной класс для KPI", options: Object.fromEntries(Object.entries(fleetClasses).map(([key, [label]]) => [key, label])) },
    { key: "bodies", label: "Типы кузовов" }, tons, capacity, { key: "routes", label: "Основные направления" },
    { key: "rate", label: "Ставка на конкретный маршрут, ₽", type: "decimal" }, payment, delay,
    { key: "insurance", label: "Страхование", options: { yes: "Подтверждено", no: "Отсутствует" } },
    { key: "reviews", label: "Рейтинг и отзывы", type: "long" }, { key: "claims", label: "Претензии", type: "long" },
    { key: "documents", label: "Проверка документов", options: { checked: "Подтверждены", pending: "Требуется проверка" } },
    { key: "counterpartyCheck", label: "Проверка контрагента", options: { checked: "Подтверждён", pending: "Требуется проверка" } },
    source, comments,
  ],
  loads: [
    { key: "customer", label: "Заказчик" }, origin, destination, { key: "distance", label: "Расстояние, км", type: "decimal" },
    { key: "cargo", label: "Тип груза" }, tons, capacity, body,
    { key: "published", label: "Дата и время публикации" }, { key: "pickup", label: "Дата погрузки", type: "date" },
    { key: "delivery", label: "Дата доставки", type: "date" }, { key: "rate", label: "Ставка заказчика, ₽", type: "decimal" },
    payment, delay, { key: "vat", label: "НДС", options: { yes: "С НДС", no: "Без НДС" } },
    { key: "advance", label: "Предоплата заказчика, ₽", type: "decimal" },
    { key: "contact", label: "Контакт при разрешённом доступе" }, contactBasis,
    { key: "reference", label: "Номер заявки у источника" }, source, comments,
  ],
  vehicles: [
    { key: "carrier", label: "Перевозчик" }, { key: "carrierId", label: "Внутренний ID перевозчика" },
    { key: "from", label: "Местоположение транспорта" }, { key: "to", label: "Предпочтительное направление" },
    { key: "available", label: "Дата освобождения", type: "date" }, { key: "vehicleType", label: "Тип транспорта" },
    tons, capacity, body, { key: "cargo", label: "Допустимые грузы" },
    { key: "rate", label: "Ставка перевозчика, ₽", type: "decimal" }, payment, delay,
    { key: "reference", label: "Номер публикации у источника" }, source, comments,
  ],
};
export const statesForRecord = (kind: Kind) => kind === "loads" || kind === "vehicles";
export const day = (value: string) => /^20\d{2}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
export const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow" }).format(new Date());
export const normalizeText = (value: string) => value.toLowerCase().replaceAll("ё", "е").replace(/[^\p{L}\d]+/gu, " ").trim();
const normalizedName = (value: string) => normalizeText(value).replace(/^(ооо|ао|пао|зао|ип) /u, "");
export const number = (value?: string) => value && Number.isFinite(Number(value)) ? Number(value) : null;
export const rub = (value: number | null) => value === null ? "—" : `${value.toLocaleString("ru-RU", { maximumFractionDigits: 2 })} ₽`;

export function publicUrl(value: string) {
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return "";
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_|yclid$|gclid$|fbclid$)/i.test(key)) url.searchParams.delete(key);
    }
    return url.href;
  } catch { return ""; }
}

function corporatePhones(value: string) {
  return [...new Set(value.split(/[,;\n]/u).map(part => {
    const digits = part.replace(/\D/g, "");
    if (digits.length === 11 && /^[78]/.test(digits)) return "+7" + digits.slice(1);
    if (digits.length === 10) return "+7" + digits;
    return part.trim().startsWith("+") && digits.length >= 8 && digits.length <= 15 ? "+" + digits : "";
  }).filter(Boolean))].join(", ");
}

export function classifyIndustry(data: Data) {
  const code = data.okved?.slice(0, 2);
  if (data.okved?.startsWith("47.91")) return "ecommerce";
  if (code === "10" || code === "11") return "food";
  if (code === "31") return "furniture";
  if (code === "23" || data.okved?.startsWith("46.73")) return "building";
  if (code === "28" || data.okved?.startsWith("46.6")) return "equipment";
  if (code === "46") return "wholesale";
  return code && Number(code) >= 12 && Number(code) <= 33 ? "manufacturing" : "";
}

export function normalize(kind: Kind, raw: Record<string, unknown>) {
  const text = (key: string, limit = 500) => ["string", "number"].includes(typeof raw[key])
    ? String(raw[key]).trim().replace(/\x00/g, "").slice(0, limit) : "";
  const name = text("name", 200).replace(/\s+/g, " ");
  if (!name) throw new Error("Укажите название записи.");
  const data: Data = {};
  for (const field of fields[kind]) {
    let value = text(field.key, field.type === "long" ? 2000 : 500);
    if (!value) continue;
    if (field.type === "url") value = publicUrl(value);
    if (field.type === "date" && !day(value)) value = "";
    if (field.type === "decimal") {
      value = value.replace(/[\s₽]/g, "").replace(",", ".");
      if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(value)) value = "";
      else value = String(Number(value));
    }
    if (field.options && !Object.hasOwn(field.options, value)) value = "";
    if (value) data[field.key] = value;
  }
  for (const [key, re] of [["inn", /^(?:\d{10}|\d{12})$/], ["ogrn", /^(?:\d{13}|\d{15})$/], ["kpp", /^\d{9}$/]] as const) {
    if (data[key]) {
      const value = data[key].replace(/[\s-]/g, "");
      if (re.test(value)) data[key] = value;
      else delete data[key];
    }
  }
  for (const key of ["city","region","from","to","address"]) {
    const location=data[key];
    if (!location) continue;
    const cleaned=location.replace(/\s+/g," ").replace(/\s*,\s*/g,", ").trim();
    data[key]=key==="address" ? cleaned : cleaned.replace(/^(?:город\s+|г\.\s*)/iu,"");
  }
  if (data.phones) {
    data.phones = corporatePhones(data.phones);
    if (!data.phones) delete data.phones;
  }
  if (data.email) {
    data.email = data.email.toLowerCase().split(/[;,\s]+/u).filter(part => /^[^@]+@[^@.]+\.[^@]+$/u.test(part)).join(", ");
    if (!data.email) delete data.email;
  }
  if (!data.contactBasis) { delete data.contact; delete data.position; }
  if (data.carrierId && !isId(data.carrierId)) delete data.carrierId;
  if (kind === "customers" && !data.industry) {
    const classification = classifyIndustry(data);
    if (classification) data.industry = classification;
  }
  if (kind === "carriers") {
    const listed = (data.fleet ?? "").split(/[,;\s]+/u).filter(key => Object.hasOwn(fleetClasses, key));
    const weight = number(data.tons);
    if (weight && weight >= 20) {
      if (/тент|tilt/iu.test(data.bodies ?? "")) listed.push("tilt20");
      if (/реф|reefer/iu.test(data.bodies ?? "")) listed.push("reefer20");
    } else if (weight && weight >= 10) listed.push("truck10");
    else if (weight && weight >= 5) listed.push("truck5");
    else if (weight && weight >= 1.5) listed.push("light");
    if (data.primaryFleet) listed.push(data.primaryFleet);
    if (listed.length) data.fleet = [...new Set(listed)].join(",");
    else delete data.fleet;
  }
  if (data.pickup && data.delivery && data.pickup > data.delivery) throw new Error("Доставка указана раньше погрузки.");
  return { name, data, keys: identityKeys(kind, name, data) };
}

export function identityKeys(kind: Kind, name: string, data: Data) {
  if (statesForRecord(kind)) {
    const date = data.pickup ?? data.available;
    const route = [data.from, data.to, date, data.tons, data.body, data.cargo].map(value => normalizeText(value ?? ""));
    // Для объединения повторных публикаций нужен полный маршрут и подтверждённый издатель.
    const publisher = normalizeText((kind === "loads" ? data.customer : data.carrierId ?? data.carrier) ?? "");
    return [data.sourceUrl && `url:${data.sourceUrl}`, route.every((item, index) => index > 3 || item) && publisher && `offer:${publisher}:${route.join("|")}`].filter(Boolean) as string[];
  }
  const nameKey = normalizedName(name);
  const locality = normalizeText(data.city ?? data.region ?? "");
  const domain = data.website && new URL(data.website).hostname.replace(/^www\./i, "");
  return [
    data.inn && `inn:${data.inn}`, data.ogrn && `ogrn:${data.ogrn}`,
    ...(data.phones?.split(", ").map(phone => `phone:${phone}`) ?? []), domain && `domain:${domain}`,
    locality && nameKey && `name:${nameKey}:${locality}`,
  ].filter(Boolean) as string[];
}

export const isConfirmable = (kind: Kind, data: Data) => statesForRecord(kind)
  ? Boolean(data.from && (kind === "vehicles" ? data.available && data.tons : data.to && data.pickup))
  : Boolean(data.inn || data.ogrn || ((data.city || data.region) && (data.website || data.phones)));

export const profileScore = (kind: Kind, data: Data, verified = false) => {
  if (kind === "customers") return Math.min(100, (data.inn ? 25 : 0) + (data.website ? 15 : 0) +
    (data.phones || data.email ? 15 : 0) + (data.needs ? 20 : 0) + (data.routes ? 10 : 0) +
    (territories.includes(data.region ?? "") || data.city === "Москва" ? 15 : 0));
  return Math.max(0, Math.min(100, (data.inn ? 15 : 0) + (data.ownFleet === "yes" ? 10 : 0) + (data.insurance === "yes" ? 15 : 0) +
    (data.documents === "checked" ? 15 : 0) + (data.counterpartyCheck === "checked" ? 15 : 0) + (verified ? 30 : 0) - (data.claims ? 10 : 0)));
};

export const kpis = {
  customers: ["Уникальные заказчики", [2000,4000,6000]], carriers: ["Потенциальные перевозчики", [1000,3000,5000]],
  verified: ["Проверенные перевозчики", [200,400,500]], loads: ["Новые актуальные грузы за сутки", [100,300,500]],
  active: ["Активные заказчики", [10,25,40]], trips: ["Выполненные перевозки", [30,100,200]],
  check: ["Средний чек, ₽", [70000,70000,70000]], turnover: ["Оборот, ₽", [2100000,7000000,14000000]],
  gross: ["Валовая прибыль, ₽", [315000,1050000,2100000]], net: ["Чистая прибыль, ₽", [55250,493000,1054000]],
  profitPerTrip: ["Валовая прибыль с перевозки, ₽", [10500,10500,10500]], margin: ["Валовая маржа, %", [15,15,15]],
} as const;

export function economics(cost: number, price: number, advance: number, clientDelay: number, carrierDelay: number) {
  const profit = Math.round((price - cost) * 100) / 100;
  const gap = clientDelay > carrierDelay && advance < cost;
  return { profit, markup: cost > 0 ? profit / cost * 100 : null, margin: price > 0 ? profit / price * 100 : null,
    capital: gap ? Math.max(0, Math.round((cost - advance) * 100) / 100) : 0, gap, loss: profit < 0 };
}
