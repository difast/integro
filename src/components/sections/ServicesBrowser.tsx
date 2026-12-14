"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { FilterTabs } from "@/components/ui/FilterTabs";

type BrowserService = {
  slug: string;
  title: string;
  summary: string;
  startsWith: string;
  resultTitle: string;
  audiences: string[];
};

export function ServiceCards({ services }: { services: BrowserService[] }) {
  return (
    <ul className="mt-5 grid gap-4 sm:grid-cols-2">
      {services.map((service) => (
        <li key={service.slug}>
          <article className="surface flex h-full flex-col border-t-[3px] border-bronze p-5 sm:p-7">
            <h3 className="text-[1.375rem] leading-snug">{service.title}</h3>
            <p className="mt-2.5 text-[0.9375rem] leading-relaxed text-muted">{service.summary}</p>
            <dl className="mt-5 grid flex-1 gap-3 border-t border-line pt-4 lg:grid-cols-2">
              <div>
                <dt className="text-[0.8125rem] text-muted">Основание</dt>
                <dd className="font-medium text-ink">{service.startsWith}</dd>
              </div>
              <div>
                <dt className="text-[0.8125rem] text-muted">Итоговый документ</dt>
                <dd className="font-medium text-ink">{service.resultTitle}</dd>
              </div>
            </dl>
            <Link
              href={`/uslugi/${service.slug}`}
              aria-label={`Подробнее: ${service.title}`}
              className="group mt-5 inline-flex min-h-11 items-center gap-2.5 self-start font-medium text-ink underline decoration-bronze underline-offset-4 hover:text-bronze-deep"
            >
              Подробнее об услуге <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </article>
        </li>
      ))}
    </ul>
  );
}

export function ServicesBrowser({
  services,
  audiences,
}: {
  services: BrowserService[];
  audiences: { key: string; label: string }[];
}) {
  const requested = useSearchParams().get("dlya");
  const active = audiences.find((item) => item.key === requested)?.key ?? "all";
  const visible = active === "all" ? services : services.filter((service) => service.audiences.includes(active));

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
        {visible.length ? <ServiceCards services={visible} /> : (
          <p className="mt-5 text-muted">Для выбранной категории пока нет услуг. <button type="button" className="text-link" onClick={() => selectAudience("all")}>Показать все</button></p>
        )}
      </div>
    </>
  );
}
