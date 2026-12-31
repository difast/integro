import { ArrowDown, ArrowUpRight } from "lucide-react";
import { formatPercent, type AnalyticsFilters } from "@/lib/analytics/filters";
import type { AnalyticsReport } from "@/lib/analytics/repository";

const date = new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeZone: "UTC" });

export function ConversionOverview({ conversions, filters }: {
  conversions: AnalyticsReport["conversions"];
  filters: AnalyticsFilters;
}) {
  const ordered = ["request_won", "win_rate", "dialog_request", "contact_request", "qualified_request", "contact_qualified"]
    .flatMap(key => conversions.filter(item => item.key === key));

  return (
    <section aria-labelledby="conversions" className="mt-4 scroll-mt-20">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 id="conversions" className="crm-panel-heading">Конверсии за период</h2>
        <p className="text-sm text-muted">{date.formatRange(new Date(filters.from), new Date(filters.to))} · МСК</p>
      </div>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        {ordered.map((item, index) => (
          <li key={item.key} className={`crm-panel min-w-0 p-3 sm:p-4 ${index === 0 ? "border-bronze/35 bg-mist" : ""}`}>
            <div className="flex items-start justify-between gap-1">
              <p className="text-sm leading-snug font-medium text-ink">{item.label}</p>
              {index === 0 && <ArrowUpRight aria-hidden="true" size={17} className="shrink-0 text-bronze-deep" />}
            </div>
            <p className="mt-1 text-2xl leading-tight font-semibold tabular-nums text-ink" data-testid={`conversion-${item.key}`}>
              {formatPercent(item.ratio)}
            </p>
            <p className="mt-1 text-xs text-muted" title={item.formula}>
              {item.ratio.value === null ? "Недостаточно данных" : `${item.ratio.numerator} из ${item.ratio.denominator}`}
            </p>
          </li>
        ))}
      </ul>
      <details className="mt-2 text-xs text-muted">
        <summary className="w-fit cursor-pointer py-1 font-medium text-ink">Как считаются конверсии</summary>
        <dl className="mt-1 grid gap-x-5 gap-y-2 sm:grid-cols-2">
          {ordered.map(item => <div key={item.key}>
            <dt className="font-medium text-ink">{item.label}</dt><dd>{item.formula}</dd>
          </div>)}
        </dl>
      </details>
    </section>
  );
}

export function SalesFunnel({ funnel }: { funnel: AnalyticsReport["funnel"] }) {
  const sales = funnel.filter(step => !["contact", "qualified", "lost"].includes(step.key));
  const max = Math.max(1, sales[0]?.count ?? 0);
  const won = funnel.find(step => step.key === "won")?.count ?? 0;
  const lost = funnel.find(step => step.key === "lost")?.count ?? 0;
  const acquisition = funnel.filter(step => step.key === "contact" || step.key === "qualified");

  return (
    <section aria-labelledby="sales-funnel" className="crm-panel min-w-0 p-4 sm:p-5">
      <h2 id="sales-funnel" className="crm-panel-heading">Воронка продаж</h2>
      <p className="mt-1 text-sm text-muted">Заявки, созданные за выбранный период</p>
      <dl className="mt-3 grid grid-cols-2 gap-2 rounded-lg bg-mist px-3 py-2">
        {acquisition.map(step => (
          <div key={step.key}>
            <dt className="text-xs text-muted">{step.label}</dt>
            <dd className="mt-0.5 font-semibold tabular-nums text-ink" data-testid={`funnel-${step.key}`}>{step.count ?? "—"}</dd>
          </div>
        ))}
      </dl>
      <ol className="mt-4 space-y-3">
        {sales.map((step, index) => (
          <li key={step.key} data-testid={`funnel-${step.key}`}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-sm font-medium text-ink">{step.label}</span>
              <span className="shrink-0 text-base font-semibold tabular-nums">{step.count ?? "—"}</span>
            </div>
            <div aria-hidden="true" className="mt-1 h-2.5 overflow-hidden rounded-full bg-mist">
              <div className={`h-full rounded-full ${step.key === "won" ? "bg-dark" : "bg-bronze"}`}
                style={{ width: `${((step.count ?? 0) / max) * 100}%` }} />
            </div>
            {index > 0 && step.fromPrevious && (
              <p className="mt-1 flex items-center gap-1 text-xs text-muted">
                <ArrowDown size={12} aria-hidden="true" />
                {step.fromPrevious.value === null ? "Нет заявок на предыдущем этапе" : <><b className="text-ink">{formatPercent(step.fromPrevious)}</b> от предыдущего этапа</>}
              </p>
            )}
          </li>
        ))}
      </ol>
      <dl className="mt-4 grid grid-cols-2 gap-2 border-t border-line pt-3 text-sm">
        <div><dt className="text-muted">Выиграно</dt><dd className="text-lg font-semibold tabular-nums">{won}</dd></div>
        <div><dt className="text-muted">Проиграно</dt><dd className="text-lg font-semibold tabular-nums" data-testid="funnel-lost">{lost}</dd></div>
      </dl>
      <details className="mt-3 border-t border-line pt-2 text-sm">
        <summary className="cursor-pointer font-medium text-ink">Правила расчёта воронки</summary>
        <p className="mt-2 text-xs text-muted">Обращения и лиды включают диалоги, начатые в периоде, и заявки без диалога. В воронке учитываются текущие и пройденные этапы. Выигранные и проигранные считаются по текущему этапу. Для каналов без данных о диалогах показатели первичных обращений и лидов недоступны.</p>
      </details>
    </section>
  );
}
