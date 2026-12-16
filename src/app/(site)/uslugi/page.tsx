import Link from "next/link";
import { Suspense } from "react";
import { ArrowDown, ArrowRight } from "lucide-react";
import { clientLinks } from "@/config/content";
import { servicePages } from "@/config/service-pages";
import { audienceLabels, getServiceDetails, type AudienceKey } from "@/config/service-details";
import { services } from "@/config/services";
import { pageMetadata } from "@/lib/metadata";
import { PageHeader } from "@/components/layout/PageHeader";
import { CtaBand } from "@/components/sections/CtaBand";
import { ServiceCards, ServicesBrowser } from "@/components/sections/ServicesBrowser";
import { ButtonLink, buttonClass } from "@/components/ui/Button";
import { SectionHead } from "@/components/ui/SectionHead";

export const metadata = pageMetadata({
  title: "Услуги",
  description:
    "Услуги ООО «Интегро»: судебная экспертиза по определению суда и экспертные исследования. Основное направление — строительные споры и недвижимость.",
  path: "/uslugi",
});

export default function ServicesPage() {
  const items = services.map((service) => {
    const details = getServiceDetails(service.slug)!;
    return {
      slug: service.slug,
      title: service.title,
      summary: service.summary,
      startsWith: details.startsWith,
      resultTitle: service.result.title,
      audiences: details.audiences,
      catalog: details.catalog,
    };
  });
  const audiences = (Object.keys(audienceLabels) as AudienceKey[]).map((key) => ({ key, label: audienceLabels[key] }));

  return (
    <>
      <PageHeader
        compact
        title="Услуги"
        crumbs={[{ label: "Услуги" }]}
        lead="Судебная экспертиза и экспертные исследования. Основное направление — качество строительства и ремонта, дефекты и повреждения недвижимости."
      >
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <a href="#napravleniya" className={buttonClass("primary", "min-h-11 px-4 py-2.5")}>
            Смотреть все услуги <ArrowDown size={16} aria-hidden="true" />
          </a>
          <ButtonLink href="/kakoy-dokument-nuzhen" variant="outline" className="min-h-11 px-4 py-2.5">
            Какой документ мне нужен?
          </ButtonLink>
        </div>
      </PageHeader>

      <section id="napravleniya" aria-labelledby="dir-title" className="container-page mt-10 scroll-mt-24 lg:mt-12 lg:scroll-mt-8">
        <SectionHead id="dir-title" title="Каталог услуг" />
        <div className="mt-3">
          <Suspense fallback={<ServiceCards services={items} />}>
            <ServicesBrowser services={items} audiences={audiences} />
          </Suspense>
        </div>
        <p className="mt-4 text-[0.9375rem] text-muted">
          Подробнее о документах{" "}
          <Link href="/stati/zaklyuchenie-eksperta-i-specialista" className="text-link">
            «Заключение эксперта и заключение специалиста: в чём разница»
          </Link>
        </p>
      </section>

      <section aria-labelledby="kinds-title" className="container-page mt-12 lg:mt-16">
        <SectionHead id="kinds-title" title="Частые задачи" />
        <ul className="mt-5 space-y-3">
          {servicePages.map((page) => (
            <li key={page.slug} className="surface">
              <Link href={`/uslugi/${page.slug}`} className="group flex items-center justify-between gap-4 rounded-[var(--radius-card)] p-5 transition-colors hover:bg-white/80 sm:px-7">
                <span>
                  <span className="block text-[1.125rem] font-medium text-ink group-hover:text-bronze-deep">{page.shortTitle}</span>
                  <span className="mt-1.5 block text-[0.9375rem] text-muted">{page.summary}</span>
                </span>
                <ArrowRight size={18} className="shrink-0 text-bronze-deep" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <nav aria-labelledby="clients-title" className="container-page mt-10 lg:mt-12">
        <div className="border-y border-line py-4">
          <h2 id="clients-title" className="text-base font-medium text-ink">Клиентам</h2>
          <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-2 text-[0.9375rem]">
            {[...clientLinks, { label: "Для юристов", href: "/dlya-yuristov" }, { label: "Статьи", href: "/stati" }].map((link) => (
              <li key={link.href}><Link href={link.href} className="text-link">{link.label}</Link></li>
            ))}
          </ul>
        </div>
      </nav>

      <CtaBand />
    </>
  );
}
