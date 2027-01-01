import { ArrowDownRight, ArrowUpRight, CircleCheck, CreditCard, FileText, PhoneMissed, Trophy } from "lucide-react";
import { formatPercent, ratio, type AnalyticsFilters } from "@/lib/analytics/filters";
import type { AnalyticsReport } from "@/lib/analytics/repository";

const date = new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeZone: "UTC" });
const primaryMetrics = [
  { key: "request_won", icon: Trophy, label: "Заявка → сделка", hint: "Выиграно из всех заявок" },
  { key: "request_paid", icon: CreditCard, label: "Заявка → оплата", hint: "С частичной или полной оплатой" },
  { key: "request_priced", icon: FileText, label: "Заявка → согласование стоимости", hint: "Дошли до согласования или счёта" },
  { key: "win_rate", icon: CircleCheck, label: "Выиграно среди закрытых", hint: "Доля без сделок, ещё открытых в CRM" },
];

export function ConversionOverview({ conversions, filters }: {
  conversions: AnalyticsReport["conversions"];
  filters: AnalyticsFilters;
}) {
  return (
    <section aria-labelledby="conversions" className="mt-4">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 id="conversions" className="text-base font-semibold text-ink">Конверсии за период</h2>
        <p className="text-sm text-muted">{date.formatRange(new Date(filters.from), new Date(filters.to))} · МСК</p>
      </div>
      <ul className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-4">
        {primaryMetrics.map(({ key, icon: Icon, label, hint }, index) => {
          const value = conversions.find(item => item.key === key)?.ratio ?? ratio(0, 0);
          return <li key={key} className={`crm-panel min-w-0 overflow-hidden p-3 sm:p-4 ${index === 0 ? "border-dark/20 bg-linear-to-br from-mist to-white" : ""}`}>
            <Icon aria-hidden="true" size={17} className={index === 0 ? "text-dark" : "text-bronze-deep"} />
            <p className="mt-2 text-sm leading-snug font-medium text-ink">{label}</p>
            <p className="mt-1 text-2xl font-semibold tracking-tight tabular-nums text-ink" data-testid={`conversion-${key}`}>{formatPercent(value)}</p>
            <p className="text-xs text-muted">{value.denominator ? `${value.numerator} из ${value.denominator}` : "Нет данных для расчёта"}</p>
            <p className="mt-1 text-xs text-muted">{hint}</p>
          </li>;
        })}
      </ul>
    </section>
  );
}

const colors = ["#7186df", "#5d72d5", "#465bbd", "#334593"];

export function SalesFunnel({ report }: { report: AnalyticsReport }) {
  const { requests, conversions, funnel } = report;
  const sales = funnel.filter(step => ["request", "negotiation", "priced", "won"].includes(step.key));
  const share = (count: number | null) => requests.total ? (count ?? 0) / requests.total * 100 : 0;
  const inWork = requests.total - requests.won - requests.lost - requests.noAnswer;
  const paid = conversions.find(item => item.key === "won_paid")?.ratio ?? ratio(0, 0);

  return (
    <div className="mt-4 grid items-start gap-3 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
      <section aria-labelledby="sales-funnel" className="crm-panel min-w-0 p-4 sm:p-5">
        <h2 id="sales-funnel" className="text-lg font-semibold text-ink">Воронка продаж</h2>
        <p className="mt-1 text-sm text-muted">Заявки, созданные за выбранный период</p>
        <ol className="mt-4 divide-y divide-line rounded-xl border border-line bg-linear-to-br from-mist/80 to-white px-2 sm:px-4">
          {sales.map((step, index) => {
            const top = share(step.count);
            const bottom = share(sales[index + 1]?.count ?? step.count);
            return <li key={step.key} className="grid min-h-16 grid-cols-[minmax(3.75rem,.75fr)_minmax(0,1.6fr)_auto] items-center gap-2 sm:gap-3" data-testid={`funnel-${step.key}`}>
              <div aria-hidden="true" className="crm-plot-reveal h-full min-h-16" style={{
                background: colors[index],
                clipPath: `polygon(${50 - top / 2}% 0, ${50 + top / 2}% 0, ${50 + bottom / 2}% 100%, ${50 - bottom / 2}% 100%)`,
                animationDelay: `${index * 75}ms`,
                animationName: "crm-funnel-reveal",
              }} />
              <div className="py-2">
                <p className="text-sm font-semibold text-ink">{step.label}</p>
                <p className="mt-0.5 text-xs text-muted">{step.fromPrevious ? `${formatPercent(step.fromPrevious)} от предыдущего этапа` : "Все заявки периода"}</p>
              </div>
              <span className="text-xl font-semibold tabular-nums text-ink">{step.count ?? "—"}</span>
            </li>;
          })}
        </ol>
        <p className="mt-3 text-xs text-muted">Переговоры и согласование учитываются по текущему этапу и истории. Разница между этапами включает заявки, которые ещё в работе.</p>
      </section>
      <div className="min-w-0 space-y-3">
        <section aria-labelledby="sales-outcomes" className="crm-panel p-4">
          <h2 id="sales-outcomes" className="text-base font-semibold text-ink">Где заявки сейчас</h2>
          <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
            {[
              { label: "В работе", value: inWork, icon: ArrowUpRight, color: "text-dark" },
              { label: "Не дозвонились", value: requests.noAnswer, icon: PhoneMissed, color: "text-bronze-deep" },
              { label: "Выиграно", value: requests.won, icon: Trophy, color: "text-success" },
              { label: "Проиграно", value: requests.lost, icon: ArrowDownRight, color: "text-danger" },
            ].map(({ label, value, icon: Icon, color }) =>
              <div className="min-w-0 rounded-lg bg-mist p-2.5" key={label}>
                <dt className="flex items-start gap-1.5 text-xs text-muted"><Icon size={14} className={`shrink-0 ${color}`} aria-hidden="true" />{label}</dt>
                <dd className="mt-1 text-xl font-semibold tabular-nums text-ink">{value}</dd>
              </div>
            )}
          </dl>
        </section>
        <section aria-labelledby="sales-payment" className="crm-panel p-4">
          <h2 id="sales-payment" className="text-base font-semibold text-ink">Оплата выигранных сделок</h2>
          <p className="mt-2 text-2xl font-semibold tabular-nums text-dark">{formatPercent(paid)}</p>
          <p className="text-sm text-muted">{paid.denominator ? `${paid.numerator} из ${paid.denominator} выигранных с оплатой` : "Выигранных сделок пока нет"}</p>
          <p className="mt-2 text-xs text-muted">{paid.denominator ? `Ждут оплаты: ${paid.denominator - paid.numerator}.` : "Частичная оплата учитывается."}</p>
        </section>
      </div>
    </div>
  );
}
