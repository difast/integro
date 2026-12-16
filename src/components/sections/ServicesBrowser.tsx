"use client";

import { useSearchParams } from "next/navigation";
import type { AudienceKey, CatalogService } from "@/config/service-details";
import { FilterTabs } from "@/components/ui/FilterTabs";
import { ServiceCards } from "./ServiceCards";

export function ServicesBrowser({
  services,
  audiences,
}: {
  services: CatalogService[];
  audiences: { key: AudienceKey; label: string }[];
}) {
  const requested = useSearchParams().get("dlya");
  const active = audiences.find((item) => item.key === requested)?.key ?? "all";

  function selectAudience(key: string) {
    if (key === active) return;
    const url = new URL(window.location.href);
    if (key === "all") url.searchParams.delete("dlya");
    else url.searchParams.set("dlya", key);
    window.history.pushState(null, "", url.pathname + url.search + url.hash);
  }

  return (
    <>
      <label className="block text-sm font-medium text-muted sm:hidden">
        Кому подходит услуга
        <select value={active} onChange={(event) => selectAudience(event.target.value)} className="mt-1 block min-h-11 w-full rounded-[var(--radius-control)] border border-line-strong bg-white px-3 text-ink">
          <option value="all">Все услуги</option>
          {audiences.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <div className="hidden sm:block">
        <FilterTabs
          tabs={[{ key: "all", label: "Все услуги" }, ...audiences]}
          active={active}
          onChange={selectAudience}
          label="Кому подходит услуга"
          wrap
        />
      </div>
      <div aria-live="polite">
        <ServiceCards services={services} audience={active === "all" ? undefined : active} />
      </div>
    </>
  );
}
