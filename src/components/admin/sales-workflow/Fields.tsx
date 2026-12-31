import type { ReactNode } from "react";

export const salesControl = "mt-1 block w-full min-w-0 rounded-[var(--radius-control)] border border-line-strong bg-white px-3 py-2 text-sm text-ink focus:border-dark focus:outline-none";

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block min-w-0 text-sm font-medium text-ink">{label}{children}</label>;
}

export function SalesPanel({ title, children, id }: { title: string; children: ReactNode; id?: string }) {
  const headingId = id ? id + "-heading" : undefined;
  return (
    <section id={id} aria-labelledby={headingId} className="crm-panel min-w-0 scroll-mt-20 p-4 sm:p-6">
      <h2 id={headingId} className="crm-panel-heading">{title}</h2>
      <div className="mt-4 space-y-4">{children}</div>
    </section>
  );
}
