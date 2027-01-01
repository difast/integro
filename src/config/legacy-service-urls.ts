/** Старые ссылки на оценочную деятельность ведут на актуальные страницы. */
export const legacyServicePaths = {
  "/uslugi/ocenka": "/uslugi",
  "/uslugi/ocenka-kvartiry": "/uslugi/sudebnaya-ekspertiza",
  "/uslugi/ocenka-biznesa": "/uslugi",
  "/uslugi/ocenka-avtomobilya": "/uslugi",
  "/uslugi/ocenka-ushcherba-ot-zaliva": "/uslugi/stroitelno-tehnicheskaya-ekspertiza",
  "/stati/ocenka-imushchestva-dlya-suda": "/uslugi/sudebnaya-ekspertiza",
} as const;

export const isRetiredService = (value: string) => /^ocenka(?:-|$)/i.test(value.trim());

export function removeLegacyServiceQuery(params: URLSearchParams): boolean {
  const retired = params.getAll("usluga").filter(isRetiredService);
  for (const value of retired) params.delete("usluga", value);
  return retired.length > 0;
}

/** Чистый адрес для сведений о заявке и её источнике. */
export function currentServiceUrl(value: string): string {
  const queryIndex = value.indexOf("?");
  const path = queryIndex < 0 ? value : value.slice(0, queryIndex);
  const key = path.replace(/\/$/, "").toLowerCase() as keyof typeof legacyServicePaths;
  const currentPath = legacyServicePaths[key] ?? path;
  if (queryIndex < 0) return currentPath;

  const query = value.slice(queryIndex + 1);
  const params = new URLSearchParams(query);
  if (!removeLegacyServiceQuery(params)) return currentPath + "?" + query;
  return params.size ? currentPath + "?" + params.toString() : currentPath;
}
