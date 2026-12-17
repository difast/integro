import Link from "next/link";
import { ArrowRight, ChevronRight } from "lucide-react";
import type { AudienceKey, CatalogService } from "@/config/service-details";

export function ServiceCards({ services, audience }: { services: CatalogService[]; audience?: AudienceKey }) {
  return (
    <ul className="mt-5 grid gap-4 sm:grid-cols-2">
      {services.map((service) => (
        <li key={service.slug}>
          <article className="surface flex h-full flex-col border-t-[3px] border-bronze p-5 sm:p-7">
            <h3 className="text-2xl leading-snug font-bold">
              <Link href={`/uslugi/${service.slug}`} className="text-link">
                {service.title}
              </Link>
            </h3>
            {audience && service.audiences.includes(audience) ? (
              <p className="mt-2.5 self-start rounded-full bg-bronze-soft px-3 py-1 text-[0.8125rem] font-medium text-ink">
                Подходит выбранной аудитории
              </p>
            ) : null}
            <p className="mt-2.5 text-[0.9375rem] leading-relaxed text-muted">{service.summary}</p>
            <ul className="mt-5 divide-y divide-line border-y border-line">
              {service.catalog.map(({ id, pageSlug, title }) => (
                <li id={id} key={id} className="scroll-mt-24 lg:scroll-mt-8">
                  <h4 className="text-base leading-snug">
                    <Link
                      href={`/uslugi/${pageSlug}`}
                      className="group flex min-h-11 items-center justify-between gap-3 px-2 py-2.5 font-semibold text-ink transition-colors hover:bg-mist hover:text-bronze-deep focus-visible:bg-mist"
                    >
                      {title}
                      <ChevronRight
                        size={16}
                        aria-hidden="true"
                        className="shrink-0 text-bronze-deep transition-transform group-hover:translate-x-0.5"
                      />
                    </Link>
                  </h4>
                </li>
              ))}
            </ul>
            <dl className="mt-auto grid gap-3 pt-5 lg:grid-cols-2">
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
