import { randomUUID } from "node:crypto";
import Link from "next/link";
import { services } from "@/config/services";
import { describeDbError } from "@/lib/db";
import { absoluteUrl } from "@/lib/site";
import { currentPeriod, isPeriod, monthNames, periodLabel } from "@/lib/sales-plan/period";
import { adMoney, adPlatforms, adStatuses, adToday, type AdPlatform, type CampaignMetrics } from "@/lib/marketing/campaigns";
import { campaignMetrics, listAdExpenses, listCampaigns } from "@/lib/marketing/campaign-repository";
import { buildTargetUrl, shortLinkPath } from "@/lib/marketing/links";
import { CopyLinkButton } from "@/components/admin/MarketingLinkControls";
import { BudgetForm, CampaignForm, ExpenseForm } from "./CampaignForms";

const linkClass = "font-medium text-bronze-deep underline underline-offset-2";
const selectClass = "mt-1 block min-h-9 rounded-[var(--radius-control)] border border-line-strong bg-white px-2 text-sm";
const cell = "px-3 py-2.5 text-right tabular-nums";
const date = (value: string) => value.split("-").reverse().join(".");
const empty: CampaignMetrics = { plan:null,spend:null,cash:null,leads:0,won:0,revenue:0 };
const total = (values: (number | null)[]) => values.some(value => value !== null)
  ? values.reduce<number>((sum, value) => sum + Math.round((value ?? 0) * 100), 0) / 100 : null;

function totals(rows: CampaignMetrics[]): CampaignMetrics {
  return {
    plan: total(rows.map(row => row.plan)), spend: total(rows.map(row => row.spend)), cash: total(rows.map(row => row.cash)),
    leads: rows.reduce((sum,row) => sum + row.leads, 0), won: rows.reduce((sum,row) => sum + row.won, 0),
    revenue: total(rows.map(row => row.revenue)) ?? 0,
  };
}

const remaining = (plan: number | null, spend: number | null) => plan === null || spend === null ? null : plan - spend;
const cost = (spend: number | null, count: number) => spend === null || !count ? null : spend / count;

const reportLabels = ["План","Расход","Остаток","Заявки","Сделки","Цена заявки","Цена сделки","Оплаты"];

function reportValues(row: CampaignMetrics, costsKnown = true, balanceKnown = true) {
  const balance = balanceKnown ? remaining(row.plan,row.spend) : null;
  return [
    adMoney(row.plan), adMoney(row.spend), adMoney(balance), row.leads, row.won,
    adMoney(costsKnown ? cost(row.spend,row.leads) : null), adMoney(costsKnown ? cost(row.spend,row.won) : null),
    adMoney(row.revenue),
  ];
}

function Numbers({ row, costsKnown = true, balanceKnown = true }: {
  row: CampaignMetrics; costsKnown?: boolean; balanceKnown?: boolean;
}) {
  const deficit = balanceKnown && (remaining(row.plan,row.spend) ?? 0) < 0;
  return reportValues(row,costsKnown,balanceKnown).map((value,index) =>
    <td key={reportLabels[index]} className={`${cell}${index === 2 && deficit ? " text-danger" : ""}`}>{value}</td>);
}

function MobileNumbers({ row, costsKnown, balanceKnown }: { row: CampaignMetrics; costsKnown?: boolean; balanceKnown?: boolean }) {
  return <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
    {reportValues(row,costsKnown,balanceKnown).map((value,index) => <div className="min-w-0" key={reportLabels[index]}>
      <dt className="text-xs text-muted">{reportLabels[index]}</dt>
      <dd className="break-words text-sm font-medium tabular-nums">{value}</dd>
    </div>)}
  </dl>;
}

export async function CampaignWorkspace({ params }: { params: Record<string, string | string[] | undefined> }) {
  const now = new Date();
  const current = currentPeriod(now);
  const picked = `${params.adYear ?? ""}-${params.adMonth ?? ""}`;
  const month = isPeriod(picked) ? picked : isPeriod(params.month) ? params.month : current;
  const year = Number(month.slice(0,4));
  const years = [...new Set([Number(current.slice(0,4)) - 1, Number(current.slice(0,4)), Number(current.slice(0,4)) + 1, year])].sort((a,b) => a-b);
  const today = adToday(now);
  const data = await Promise.all([listCampaigns(), campaignMetrics(month), listAdExpenses(month)]).catch(error => {
    console.error("[marketing] campaign report:", describeDbError(error));
    return null;
  });
  if (!data) return <p className="crm-panel mt-4 p-4" role="alert">Кампании временно недоступны.</p>;
  const [campaigns, metrics, expenses] = data;
  const reported = campaigns.filter(campaign => {
    const row = metrics.get(campaign.id) ?? empty;
    return (campaign.starts_on.slice(0,7) <= month && (!campaign.ends_on || campaign.ends_on.slice(0,7) >= month)) ||
      row.plan !== null || row.spend !== null || row.cash !== null || row.leads > 0;
  });
  const portfolio = reported.map(campaign => metrics.get(campaign.id) ?? empty);
  const summary = totals(portfolio);
  const balancesKnown = (rows: CampaignMetrics[]) => rows.every(row => row.plan !== null && row.spend !== null);
  const portfolioBalance = balancesKnown(portfolio) ? remaining(summary.plan,summary.spend) : null;
  const platformRows = (Object.keys(adPlatforms) as AdPlatform[]).flatMap(platform => {
    const items = reported.filter(campaign => campaign.platform === platform);
    const rows = items.map(item => metrics.get(item.id) ?? empty);
    return items.length ? [{ platform, items, metrics: totals(rows), costsKnown:rows.every(row => row.spend !== null), balanceKnown:balancesKnown(rows) }] : [];
  });

  return <div className="mt-5 space-y-4">
    <nav className="flex flex-wrap gap-x-4 gap-y-2 text-sm" aria-label="Разделы маркетинга">
      <a className={linkClass} href="#ad-budget">Бюджет и результаты</a>
      <a className={linkClass} href="#ad-campaigns">Кампании</a>
      <a className={linkClass} href="#links-title">Короткие ссылки</a>
    </nav>
    <section id="ad-budget" aria-labelledby="ad-budget-title" className="crm-panel scroll-mt-20 space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="ad-budget-title" className="crm-panel-heading">Бюджет и результаты</h2>
          <p className="mt-1 text-sm text-muted">{periodLabel(month)} · МСК</p>
        </div>
        <form action="/admin/marketing#ad-budget" className="flex flex-wrap items-end gap-2">
          {typeof params.period === "string" && <input type="hidden" name="period" value={params.period} />}
          <label className="text-xs font-medium">Месяц<select className={selectClass} name="adMonth" defaultValue={month.slice(5)}>
            {monthNames.map((label,index) => <option key={label} value={String(index+1).padStart(2,"0")}>{label}</option>)}
          </select></label>
          <label className="text-xs font-medium">Год<select className={selectClass} name="adYear" defaultValue={String(year)}>
            {years.map(value => <option value={value} key={value}>{value}</option>)}
          </select></label>
          <button className="min-h-9 rounded-[var(--radius-control)] bg-dark px-3 text-sm text-white">Показать</button>
        </form>
      </div>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {[
          ["План", adMoney(summary.plan)], ["Расход за размещение", adMoney(summary.spend)], ["Остаток", adMoney(portfolioBalance)],
          ["Оплачено площадкам", adMoney(summary.cash)], ["Оплаты клиентов", adMoney(summary.revenue)],
        ].map(([title,value]) => <div key={title} className="min-w-0 rounded-[var(--radius-control)] bg-mist px-3 py-2">
          <dt className="text-xs text-muted">{title}</dt><dd className="break-words text-base font-semibold tabular-nums text-ink">{value}</dd>
        </div>)}
      </dl>
      {platformRows.length ? <><div className="hidden overflow-x-auto lg:block" role="region" tabIndex={0} aria-label="Результаты по площадкам и кампаниям">
        <table className="w-full min-w-[800px] border-collapse text-sm">
          <thead className="border-b border-line text-xs text-muted"><tr>
            <th scope="col" className="px-3 py-2 text-left">Площадка и кампания</th>
            {reportLabels.map(label =>
              <th key={label} scope="col" className={cell}>{label}</th>)}
          </tr></thead>
          {platformRows.map(({platform,items,metrics: row,costsKnown,balanceKnown}) => <tbody className="border-b border-line" key={platform}>
            <tr className="bg-mist font-semibold"><th scope="row" className="px-3 py-2 text-left">{adPlatforms[platform]}</th><Numbers row={row} costsKnown={costsKnown} balanceKnown={balanceKnown} /></tr>
            {items.map(campaign => <tr key={campaign.id}>
              <th scope="row" className="px-3 py-2 text-left font-normal"><a className={linkClass} href={`#campaign-${campaign.id}`}>{campaign.title}</a></th>
              <Numbers row={metrics.get(campaign.id) ?? empty} />
            </tr>)}
          </tbody>)}
        </table>
      </div>
      <div className="space-y-3 lg:hidden">
        {platformRows.map(({ platform,items,metrics:row,costsKnown,balanceKnown }) => <section className="rounded-md border border-line p-3" key={platform}>
          <h3 className="text-sm font-semibold">{adPlatforms[platform]}</h3>
          <MobileNumbers row={row} costsKnown={costsKnown} balanceKnown={balanceKnown} />
          <details className="mt-3 border-t border-line pt-2">
            <summary className="cursor-pointer text-sm font-medium">Кампании площадки</summary>
            <ul className="divide-y divide-line">
              {items.map(campaign => <li key={campaign.id} className="py-2">
                <a className={`${linkClass} text-sm`} href={`#campaign-${campaign.id}`}>{campaign.title}</a>
                <MobileNumbers row={metrics.get(campaign.id) ?? empty} />
              </li>)}
            </ul>
          </details>
        </section>)}
      </div></> : <p className="text-sm text-muted">За этот месяц пока нет кампаний или расходов.</p>}
      <p className="text-xs text-muted">Расход учитывается в месяце размещения, оплата площадке — по дате платежа. Сделки и оплаты клиентов показаны по заявкам выбранного месяца, включая результат, полученный позже. Суммы оплат клиентов учитываются в рублях. Прочерк означает, что данных для расчёта пока нет.</p>
    </section>

    <section id="ad-campaigns" aria-labelledby="ad-campaigns-title" className="scroll-mt-20 space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="ad-campaigns-title" className="crm-panel-heading">Кампании</h2>
        <Link className={`${linkClass} text-sm`} href="/admin/zayavki/novaya">Новая заявка со звонка или из сообщения</Link>
      </div>
      <details className="crm-panel p-4">
        <summary className="cursor-pointer text-sm font-semibold">Добавить кампанию</summary>
        <CampaignForm id={randomUUID()} today={today} />
      </details>
      {campaigns.map(campaign => {
        const metric = metrics.get(campaign.id) ?? empty;
        const campaignExpenses = expenses.filter(expense => expense.campaign_id === campaign.id);
        const target = buildTargetUrl({
          slug:campaign.slug,targetPath:campaign.target_path,utmSource:campaign.utm_source,utmMedium:campaign.utm_medium,utmCampaign:campaign.utm_campaign,
        });
        const short = shortLinkPath(campaign.slug);
        return <article key={campaign.id} id={`campaign-${campaign.id}`} className="crm-panel scroll-mt-20 space-y-3 p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs text-muted">{adPlatforms[campaign.platform]}{campaign.placement ? ` · ${campaign.placement}` : ""}</p>
              <h3 className="mt-1 break-words text-base font-semibold text-ink">{campaign.title}</h3>
              <p className="mt-1 text-xs text-muted">{services.find(service => service.slug === campaign.service)?.title ?? "Все услуги"}
                { ` · с ${date(campaign.starts_on)}` }{campaign.ends_on ? ` по ${date(campaign.ends_on)}` : ""}
                {campaign.published_on ? ` · публикация ${date(campaign.published_on)}` : ""}</p>
            </div>
            <span className="rounded-full bg-mist px-2 py-1 text-xs text-ink">{adStatuses[campaign.status]}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <CopyLinkButton url={absoluteUrl(target) ?? target} label={`UTM · ${campaign.title}`} buttonText="Скопировать UTM-ссылку" />
            <CopyLinkButton url={absoluteUrl(short) ?? short} label={`короткая · ${campaign.title}`} buttonText="Скопировать короткую ссылку" />
            {campaign.publication_url && <a className={`${linkClass} text-sm`} href={campaign.publication_url} target="_blank" rel="noopener noreferrer">Открыть размещение</a>}
          </div>
          <p className="text-sm text-muted">{periodLabel(month)} · план {adMoney(metric.plan)} · расход {adMoney(metric.spend)} · заявок {metric.leads}</p>
          <details className="border-t border-line pt-2">
            <summary className="cursor-pointer text-sm font-medium">Бюджет и расходы</summary>
            <div className="mt-3 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
              <BudgetForm key={month} campaign={campaign.id} month={month} amount={metric.plan} />
              <div className="space-y-3">
                <p className="text-xs text-muted">При оплате нескольких месяцев внесите сумму за каждый месяц размещения отдельной записью с общей датой оплаты.</p>
                <ExpenseForm key={`new-${month}`} id={randomUUID()} campaign={campaign.id} month={month} today={today} />
                {campaignExpenses.length > 0 && <ul className="divide-y divide-line border-t border-line">
                  {campaignExpenses.map(expense => <li className="py-2 text-sm" key={expense.id}>
                    <details>
                      <summary className="cursor-pointer">{adMoney(Number(expense.amount))} · оплачено {date(expense.paid_on)}
                        {expense.description ? ` · ${expense.description}` : ""}</summary>
                      <div className="mt-3"><ExpenseForm id={expense.id} campaign={campaign.id} month={month} today={today} expense={expense} /></div>
                    </details>
                  </li>)}
                </ul>}
              </div>
            </div>
          </details>
          <details className="border-t border-line pt-2">
            <summary className="cursor-pointer text-sm font-medium">Редактировать кампанию</summary>
            <CampaignForm id={campaign.id} campaign={campaign} today={today} />
          </details>
        </article>;
      })}
    </section>
  </div>;
}
