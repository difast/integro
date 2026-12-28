import Link from "next/link";
import { legalDocuments } from "@/config/legal";

export function MailingConsentField({ id, checked, compact = false }: { id: string; checked?: boolean; compact?: boolean }) {
  return <div className={`flex items-start gap-3 ${compact ? "mt-2" : "mt-4"}`}>
    <input id={id} name="mailingConsent" type="checkbox" defaultChecked={checked}
      className="mt-0.5 size-5 shrink-0 accent-[var(--color-dark)]" />
    <div className={compact ? "text-[0.8125rem] leading-snug text-ink" : "text-sm leading-relaxed text-ink"}>
      <label htmlFor={id}>{compact
        ? "Получать информационные и рекламные письма на email (необязательно)."
        : "Хочу получать информационные и рекламные письма ООО «Интегро» на указанный email (необязательно)."}</label>{" "}
      <Link href={legalDocuments.mailingConsent.href} target="_blank" className="text-link">Условия рассылки</Link>
    </div>
  </div>;
}
