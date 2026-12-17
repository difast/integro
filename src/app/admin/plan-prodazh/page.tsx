import type { Metadata } from "next";
import Link from "next/link";
import { getService } from "@/config/services";
import { requireAdminPage } from "@/lib/admin/auth";
import { describeDbError } from "@/lib/db";
import { requestChannels } from "@/lib/requests/funnel";
import { computeMetrics, computeTotals, emptyPlanInput, formatPercent, formatRub } from "@/lib/sales-plan/calc";
import { EXPENSES_PER_PAGE, getExpenseMonths, listExpenses } from "@/lib/sales-plan/expenses";
import { financeSections, financeUrl, margin } from "@/lib/sales-plan/finance";
import { currentPeriod, isPeriod, shiftPeriod } from "@/lib/sales-plan/period";
import { emptyAuto, getAutoFacts, getHistory, getPlans, listDirections } from "@/lib/sales-plan/repository";
import { DirectionsForm } from "@/components/admin/sales-plan/DirectionsForm";
import { ExpenseLedger } from "@/components/admin/sales-plan/ExpenseLedger";
import { FinanceWorkspace } from "@/components/admin/sales-plan/FinanceWorkspace";
import { RevenueHistory } from "@/components/admin/sales-plan/RevenueHistory";
import { SalesPlanBoard } from "@/components/admin/sales-plan/SalesPlanBoard";
import { getTaxFinance } from "@/lib/tax-calendar/repository";
import { rubles, taxPath } from "@/lib/tax-calendar/model";

export const metadata: Metadata = { title: "Финансы" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function load(period: string, requestedPage: number) {
  try {
    const [directions, plans, auto, history, expensesByMonth] = await Promise.all([
      listDirections(),
      getPlans(period),
      getAutoFacts(period),
      getHistory(period, 12),
      getExpenseMonths(shiftPeriod(period, -11), period),
    ]);
    const expenseMonth = expensesByMonth[period] ?? { total: 0, marketing: 0, count: 0 };
    const pages = Math.max(1, Math.ceil(expenseMonth.count / EXPENSES_PER_PAGE));
    const page = Math.min(requestedPage, pages);
    const expenses = expenseMonth.count ? await listExpenses(period, page) : [];
    return { directions, plans, auto, history, expensesByMonth, expenseMonth, expenses, page, pages };
  } catch (error) {
    console.error("[admin] failed to load finances:", describeDbError(error));
    return null;
  }
}

export default async function FinancePage({ searchParams }: Props) {
  await requireAdminPage();
  const params = await searchParams;
  const now = new Date();
  const current = currentPeriod(now);
  const period = isPeriod(params.period) ? params.period : current;
  const view = financeSections.find(({ id }) => id === params.view)?.id ?? "overview";
  const requestedPage = typeof params.page === "string" && /^[1-9]\d{0,8}$/.test(params.page) ? Number(params.page) : 1;
  const data = await load(period, requestedPage);

  if (!data) {
    return (
      <div className="container-page mt-6">
        <div role="alert" className="crm-panel border-l-[3px] border-danger p-4">
          <h1 className="text-lg">Финансы временно недоступны</h1>
          <p className="mt-1 text-sm text-muted">Не удалось загрузить данные. Обновите страницу позже.</p>
        </div>
      </div>
    );
  }

  const { directions, plans, auto, history, expensesByMonth, expenseMonth, expenses, page, pages } = data;
  const tax = view === "overview" ? await getTaxFinance(period).catch(error => {
    console.error("[admin] failed to load tax totals:", describeDbError(error));
    return null;
  }) : null;
  const records = Object.fromEntries(
    Object.entries(plans).map(([id, record]) => [id, { input: record.input, version: record.version, updatedAt: record.updatedAt.toISOString() }]),
  );
  const previous = history.at(-2)!;
  const previousMetrics = Object.fromEntries(directions.map(({ id }) => [
    id, computeMetrics(previous.plans[id] ?? emptyPlanInput(), previous.auto[id] ?? emptyAuto()),
  ]));
  const currentRevenue = computeTotals(directions.map(({ id }) => computeMetrics(plans[id]?.input ?? emptyPlanInput(), auto.byDirection[id] ?? emptyAuto()))).revenue;
  const trend = history.map((month) => {
    const revenue = month.period === period ? currentRevenue : computeTotals(directions.map(({ id }) => (
      computeMetrics(month.plans[id] ?? emptyPlanInput(), month.auto[id] ?? emptyAuto())
    ))).revenue;
    return { period: month.period, plan: revenue.plan, revenue: revenue.fact, expenses: expensesByMonth[month.period]?.total ?? 0 };
  });
  const currentMargin = margin(currentRevenue.fact, expenseMonth.total);
  const channelLabels = Object.fromEntries(requestChannels.map((channel) => [channel.value, channel.label]));
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

  const cards = [
    { label: "Выручка", value: formatRub(currentRevenue.fact, true), note: "Факт за месяц", id: "finance-revenue" },
    { label: "План выручки", value: formatRub(currentRevenue.plan, true), note: currentRevenue.completion === null ? "Выполнение —" : `Выполнено ${formatPercent(currentRevenue.completion)}`, id: "finance-plan" },
    { label: "Расходы", value: formatRub(expenseMonth.total, true), note: `Из них маркетинг · ${formatRub(expenseMonth.marketing, true)}`, id: "finance-expenses" },
    { label: "Маржа", value: formatRub(currentMargin.amount, true), note: currentMargin.percent === null ? "Выручка минус расходы" : `${formatPercent(currentMargin.percent)} от выручки`, id: "finance-margin" },
  ];

  return (
    <FinanceWorkspace
      key={period}
      period={period}
      current={current}
      view={view}
      panels={{
        overview: (
          <div className="space-y-2.5">
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Итоги месяца">
              {cards.map(({ label, value, note, id }) => (
                <div key={id} className="crm-panel min-w-0 px-2.5 py-2 sm:px-3">
                  <dt className="text-xs font-medium text-muted">{label}</dt>
                  <dd data-testid={id} className={`mt-0.5 break-words text-base font-semibold leading-tight tabular-nums sm:text-lg ${id === "finance-margin" && (currentMargin.amount ?? 0) < 0 ? "text-danger" : "text-ink"}`}>{value}</dd>
                  <dd className="mt-0.5 text-[0.6875rem] text-muted">{note}</dd>
                </div>
              ))}
            </dl>
            {auto.unclassified.paid ? <p className="text-xs text-muted">Оплат без направления · {auto.unclassified.paid}. <Link className="font-medium text-bronze-deep underline underline-offset-2" href={financeUrl(period, "plan")}>Проверить в плане</Link></p> : null}
            {tax && <div className="crm-panel flex flex-wrap items-baseline gap-x-4 gap-y-1 px-3 py-2 text-xs text-muted" aria-label="Налоги за месяц">
              <Link className="font-medium text-bronze-deep underline underline-offset-2" href={`${taxPath}?month=${period}`}>Налоги и отчётность за месяц</Link>
              <span>План по срокам {rubles(tax.plan)}{tax.unknown > 0 ? ` · без суммы ${tax.unknown}` : ""}</span>
              <span>Факт по дате оплаты {rubles(tax.fact)}</span>
              {tax.review > 0 && <span>Требуют проверки {tax.review}</span>}
              <span>Маржа учитывает расходы из журнала</span>
            </div>}
            {view === "overview" ? <RevenueHistory history={trend} /> : null}
          </div>
        ),
        plan: (
          <SalesPlanBoard
            period={period}
            directions={directions}
            records={records}
            auto={Object.fromEntries(directions.map(({ id }) => [id, auto.byDirection[id] ?? emptyAuto()]))}
            unclassified={auto.unclassified}
            previous={{ period: previous.period, metrics: previousMetrics }}
            channelLabels={channelLabels}
          />
        ),
        expenses: <ExpenseLedger period={period} today={today} expenses={expenses} total={expenseMonth.total} marketing={expenseMonth.marketing} count={expenseMonth.count} page={page} pages={pages} />,
        history: view === "history" ? <RevenueHistory history={trend} extended /> : null,
        directions: (
          <div className="crm-panel p-3 sm:p-4">
            <h2 className="mb-2 text-base font-semibold text-ink">Названия направлений</h2>
            <DirectionsForm directions={directions.map((direction) => ({
              id: direction.id, title: direction.title,
              services: direction.serviceSlugs.map((slug) => getService(slug)?.title ?? slug).join(", "),
            }))} />
          </div>
        ),
      }}
    />
  );
}
