import { isId, type Status } from "./model";
import type { Filters } from "./repository";

export function tekFilters(params: URLSearchParams, offers = false): Filters {
  const state = params.get("state") ?? (offers ? "current" : "");
  const page = Number(params.get("page") ?? "1");
  return { q:(params.get("q") ?? "").slice(0,120),region:params.get("region")==="Москва и область" ? "priority" : (params.get("region") ?? "").slice(0,120),
    classification:(params.get("classification") ?? "").slice(0,50),
    state:["review","current","archived"].includes(state) ? state as Status : "",
    favorite:params.get("favorite")==="1",sort:params.get("sort") ?? "",
    page:Number.isSafeInteger(page) && page>0 && page<=10000 ? page : 1 };
}
export const findId = (value: string | null) => value && isId(value) ? value : undefined;
