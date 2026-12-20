import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { SiteChrome } from "@/components/layout/SiteChrome";
import { ButtonLink } from "@/components/ui/Button";

export const metadata: Metadata = {
  title: "Страница не найдена",
  robots: { index: false },
};

export default function NotFound() {
  return (
    <SiteChrome>
      <section className="container-page py-6 sm:py-8 lg:py-12" aria-labelledby="not-found-title">
        <div className="panel grid overflow-hidden bg-white lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div
            aria-hidden="true"
            className="relative isolate grid min-h-36 place-items-center overflow-hidden bg-dark px-5 py-6 lg:order-last lg:min-h-full"
          >
            <div
              className="absolute inset-0 -z-10 opacity-[0.07]"
              style={{
                backgroundImage: "linear-gradient(#fff 1px, transparent 1px), linear-gradient(90deg, #fff 1px, transparent 1px)",
                backgroundSize: "36px 36px",
              }}
            />
            <div className="absolute -right-24 -bottom-40 -z-10 size-96 rounded-full border border-bronze/40" />
            <span className="text-[clamp(4rem,12vw,10rem)] leading-none font-semibold tracking-[-0.07em] text-bronze">
              404
            </span>
          </div>

          <div className="px-5 py-9 sm:px-10 sm:py-12 lg:px-12 lg:py-16">
            <h1 id="not-found-title" className="h-page">
              <span className="sr-only">Ошибка 404. </span>
              Страница не найдена
            </h1>
            <p className="lead mt-5 max-w-lg">
              Проверьте адрес или выберите нужную услугу в каталоге.
            </p>

            <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              <ButtonLink href="/">На главную</ButtonLink>
              <ButtonLink href="/uslugi" variant="outline">
                Каталог услуг
                <ArrowRight aria-hidden="true" className="size-4" />
              </ButtonLink>
            </div>
            <p className="mt-7 border-t border-line pt-5 text-muted">
              Нужна помощь? <Link href="/kontakty" className="text-link">Свяжитесь с нами</Link>.
            </p>
          </div>
        </div>
      </section>
    </SiteChrome>
  );
}
