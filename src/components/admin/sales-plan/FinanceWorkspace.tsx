"use client";

import type { ReactNode } from "react";
import { MonthPicker } from "@/components/admin/MonthPicker";
import { financeSections, financeUrl, type FinanceSection } from "@/lib/sales-plan/finance";
import { FinanceNav } from "./FinanceNav";

export function FinanceWorkspace({ period, current, view, panels }: {
  period: string;
  current: string;
  view: FinanceSection;
  panels: Record<FinanceSection, ReactNode>;
}) {
  return (
    <div className="finance-workspace container-page mt-3 min-w-0 lg:mt-6">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h1 className="crm-page-title">Финансы</h1>
        {/* Full navigation lets the browser warn about unsaved finance edits. */}
        <MonthPicker period={period} current={current} href={financeUrl(period, view)} />
      </div>

      <FinanceNav period={period} view={view} />

      {financeSections.map(({ id, label }) => (
        <section key={id} aria-label={label} hidden={view !== id} className="mt-3">
          {panels[id]}
        </section>
      ))}
    </div>
  );
}
