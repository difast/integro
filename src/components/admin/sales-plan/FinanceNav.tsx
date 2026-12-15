import Link from "next/link";
import { SlidersHorizontal } from "lucide-react";
import { financeSections, financeUrl, type FinanceSection } from "@/lib/sales-plan/finance";
import { taxPath } from "@/lib/tax-calendar/model";

export function FinanceNav({ period, view }: { period: string; view: FinanceSection | "taxes" }) {
  const sections = [...financeSections, { id: "taxes", label: "Налоги и отчётность" }] as const;
  return (
    <nav aria-label="Разделы финансов" className="mt-3 flex flex-wrap gap-1.5 border-b border-line pb-2.5">
      {sections.map(({ id, label }) => (
        <Link
          key={id}
          href={id === "taxes" ? `${taxPath}?month=${period}` : financeUrl(period, id)}
          aria-current={view === id ? "page" : undefined}
          aria-label={label}
          title={id === "directions" ? label : undefined}
          scroll={false}
          className={`inline-flex items-center rounded-[var(--radius-control)] px-1.5 py-2 text-xs font-medium sm:px-3 sm:text-sm ${view === id ? "bg-dark text-white" : "text-ink hover:bg-mist"}`}
        >
          {id === "directions" ? <SlidersHorizontal aria-hidden="true" size={16} className="sm:hidden" /> : null}
          <span className={id === "directions" ? "hidden sm:inline" : undefined}>{label}</span>
        </Link>
      ))}
    </nav>
  );
}
