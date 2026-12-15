import { currentServiceUrl } from "@/config/legacy-service-urls";

export const utmKeys = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"] as const;
const attributionKeys = [...utmKeys, "referrer", "landing"] as const;

type PageView = { path: string; at: number };

export type Attribution = Partial<Record<(typeof attributionKeys)[number], string>> & {
  journey?: PageView[];
  pageViews?: number;
  submittedAt?: number;
};

export const ATTRIBUTION_STORAGE_KEY = "integro-attribution";
const MAX_JOURNEY_PAGES = 20;
const MAX_PAGE_VIEWS = 100_000;
let capturedDocument = false;
const VALUE_RE = /^[\p{L}\p{N}_.\-+:/ %|]{1,100}$/u;

function pagePath(value: unknown): string | null {
  if (typeof value !== "string" || !/^\/(?!\/)[\w./-]{0,199}$/.test(value)) return null;
  return currentServiceUrl(value);
}

function timestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= 8_640_000_000_000_000;
}

/** Белый список полей. В маршруте сохраняются только пути сайта без параметров и якорей. */
export function parseAttribution(raw: unknown): Attribution | null {
  if (typeof raw !== "string" || raw.length > 6500) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const payload = data as Record<string, unknown>;
  const result: Attribution = {};
  for (const key of attributionKeys) {
    const value = payload[key];
    if (key === "landing") {
      const path = pagePath(value);
      if (path) result.landing = path;
      continue;
    }
    if (typeof value !== "string") continue;
    const trimmed = value.trim().slice(0, 100);
    if (key === "referrer" && !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(trimmed)) continue;
    if (VALUE_RE.test(trimmed)) result[key] = trimmed;
  }

  if (Array.isArray(payload.journey) && payload.journey.length <= MAX_JOURNEY_PAGES) {
    const pages: PageView[] = [];
    for (const entry of payload.journey) {
      if (!entry || typeof entry !== "object") continue;
      const path = pagePath(entry.path);
      const last = pages.at(-1);
      if (path && timestamp(entry.at) && (!last || entry.at >= last.at)) pages.push({ path, at: entry.at });
    }
    if (pages.length) {
      result.journey = pages;
      result.pageViews = Number.isSafeInteger(payload.pageViews) && Number(payload.pageViews) <= MAX_PAGE_VIEWS
        ? Math.max(pages.length, Number(payload.pageViews)) : pages.length;
      if (timestamp(payload.submittedAt) && payload.submittedAt >= pages.at(-1)!.at) {
        result.submittedAt = payload.submittedAt;
      }
    }
  }
  return Object.keys(result).length ? result : null;
}

function searchEngine(host: string): string | null {
  if (/^(?:[^.]+\.)*google\.(?:com|ru|by|kz|co\.uk|de|com\.tr|fr|com\.ua|com\.au|ca|it|se|nl|es|pl)$/i.test(host)) return "Google";
  if (/^(?:[^.]+\.)*(?:ya\.ru|yandex\.(?:ru|com|by|kz|uz|com\.tr))$/i.test(host)) return "Яндекс";
  if (/^(?:[^.]+\.)*bing\.com$/i.test(host)) return "Bing";
  if (/^(?:[^.]+\.)*duckduckgo\.com$/i.test(host)) return "DuckDuckGo";
  if (/^go\.mail\.ru$/i.test(host)) return "Поиск Mail.ru";
  return null;
}

/** UTM и домен перехода — независимые признаки. Отсутствие обоих не подтверждает прямой заход. */
export function describeAttribution(value: Attribution | null | undefined): string {
  if (value?.utm_source) return [value.utm_source, value.utm_medium, value.utm_campaign].filter(Boolean).join(" / ");
  if (value?.referrer) {
    const engine = searchEngine(value.referrer);
    return engine ? `Переход из поиска · ${engine}` : `Переход с ${value.referrer}`;
  }
  return "Источник не определён";
}

/** Маршрут живёт во вкладке и передаётся только при отправке формы. */
export function captureAttribution(): Attribution | null {
  try {
    const path = pagePath(window.location.pathname);
    if (!path) return null;
    const referrer = document.referrer ? new URL(document.referrer).hostname : "";
    const externalHost = referrer.replace(/^www\./, "") !== window.location.hostname.replace(/^www\./, "")
      ? referrer : "";
    const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    const arrivedFromOutside = !capturedDocument && externalHost && navigation?.type === "navigate";
    capturedDocument = true;
    const stored = arrivedFromOutside ? null : parseAttribution(sessionStorage.getItem(ATTRIBUTION_STORAGE_KEY));
    const value: Attribution = stored ?? { landing: path };
    if (!stored) {
      const params = new URLSearchParams(window.location.search);
      for (const key of utmKeys) {
        const tag = params.get(key);
        if (tag) value[key] = tag.slice(0, 100);
      }
      if (externalHost) value.referrer = externalHost;
    }

    const pages = value.journey ?? [];
    const last = pages.at(-1);
    if (last?.path !== path) {
      const at = Math.max(Date.now(), last?.at ?? 0);
      value.journey = pages.length === MAX_JOURNEY_PAGES
        ? [pages[0]!, ...pages.slice(2), { path, at }]
        : [...pages, { path, at }];
      value.pageViews = Math.min((value.pageViews ?? pages.length) + 1, MAX_PAGE_VIEWS);
      sessionStorage.setItem(ATTRIBUTION_STORAGE_KEY, JSON.stringify(value));
    }
    return value;
  } catch {
    return null;
  }
}

export function readAttribution(): string {
  const value = captureAttribution();
  if (!value?.journey?.length) return "";
  return JSON.stringify({ ...value, submittedAt: Math.max(Date.now(), value.journey.at(-1)!.at) });
}
