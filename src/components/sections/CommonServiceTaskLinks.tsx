import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { getServicePage } from "@/config/service-pages";

const taskSlugs = [
  "ekspertiza-remonta-kvartiry",
  "dosudebnaya-pretenziya",
  "obsledovanie-konstruktsiy",
  "proverka-smet",
];

export function CommonServiceTaskLinks() {
  return (
    <ul className="mt-5 grid gap-3 sm:grid-cols-2">
      {taskSlugs.map((slug) => {
        const page = getServicePage(slug);
        if (!page) throw new Error(`Missing common service task: ${slug}`);

        return (
          <li key={slug} className="surface">
            <Link
              href={`/uslugi/${slug}`}
              className="group flex h-full items-center justify-between gap-4 rounded-[var(--radius-card)] p-5 transition-colors hover:bg-white/80 sm:px-7"
            >
              <span>
                <span className="block text-[1.125rem] font-medium text-ink group-hover:text-bronze-deep">{page.commonTask}</span>
                <span className="mt-1.5 block text-[0.9375rem] text-muted">{page.summary}</span>
              </span>
              <ArrowRight size={18} className="shrink-0 text-bronze-deep" aria-hidden="true" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
