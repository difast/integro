import { randomUUID } from "node:crypto";
import Link from "next/link";
import { services } from "@/config/services";
import { describeDbError } from "@/lib/db";
import { formatMoscowDateTime } from "@/lib/requests/csv";
import { requestNumberOf } from "@/lib/requests/number";
import { absoluteUrl } from "@/lib/site";
import { currentPeriod, isPeriod, monthNames, periodLabel } from "@/lib/sales-plan/period";
import { adExpenseKinds, adMoney, adPlatforms, adStatuses, adToday, type AdExpenseKind, type AdPlatform, type CampaignMetrics } from "@/lib/marketing/campaigns";
import { campaignClientCounts, campaignMetrics, campaignRequests, campaignRequestsPageSize, listAdExpenses, listCampaigns } from "@/lib/marketing/campaign-repository";
import { buildTargetUrl, shortLinkPath } from "@/lib/marketing/links";
import { CopyLinkButton } from "@/components/admin/MarketingLinkControls";
import { marketingButtonMotion } from "./styles";
import { BudgetForm, CampaignForm, ExpenseForm, MarketingDeleteForm } from "./CampaignForms";

const linkClass = "font-medium text-bronze-deep underline underline-offset-2";
const sectionToggle = `cursor-pointer rounded-lg px-2 py-2 font-medium hover:bg-mist ${marketingButtonMotion}`;
const expenseLinkClass = `inline-flex min-h-11 items-center rounded-lg border border-[#c8ddd7] bg-[#edf6f3] px-3 py-2 font-medium text-[#173f36] hover:bg-[#dceee8] ${marketingButtonMotion}`;
const avitoKinds = ["avito_subscription", "avito_listing"] as const;

function expenseLink(month: string, campaign: string, kind?: AdExpenseKind) {
  const params = new URLSearchParams({ view: "payments", month, campaign });
  if (kind) params.set("kind", kind);
  return `/admin/marketing?${params.toString()}#add-ad-payment`;
}

const selectClass = "mt-1.5 block min-h-12 max-w-full rounded-[var(--radius-control)] border border-line-strong bg-white px-3 text-base";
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
      <dt className="text-muted">{reportLabels[index]}</dt>
      <dd className="break-words font-medium tabular-nums">{value}</dd>
    </div>)}
  </dl>;
}

export async function CampaignWorkspace({ params, view }: {
  params: Record<string, string | string[] | undefined>;
  view: "campaigns" | "payments" | "results";
}) {
  const now = new Date();
  const current = currentPeriod(now);
  const picked = `${params.adYear ?? ""}-${params.adMonth ?? ""}`;
  const month = isPeriod(picked) ? picked : isPeriod(params.month) ? params.month : current;
  const year = Number(month.slice(0,4));
  const years = [...new Set([Number(current.slice(0,4)) - 1, Number(current.slice(0,4)), Number(current.slice(0,4)) + 1, year])].sort((a,b) => a-b);
  const today = adToday(now);
  const data = await Promise.all([listCampaigns(), campaignMetrics(month), listAdExpenses(month, true)]).catch(error => {
    console.error("[marketing] campaign report:", describeDbError(error));
    return null;
  });
  if (!data) return <p className="crm-panel mt-4 p-4" role="alert">Кампании временно недоступны.</p>;
  const [campaigns, metrics, expenses] = data;
  const focusedCampaign = view === "campaigns" ? campaigns.find(campaign => campaign.id === params.campaign) : undefined;
  const requestsPage = typeof params.requestsPage === "string" && /^[1-9]\d{0,4}$/.test(params.requestsPage) ? Number(params.requestsPage) : 1;
  const [clientCounts, linkedRequests] = await Promise.all([
    view === "campaigns" ? campaignClientCounts() : Promise.resolve(new Map<string, number>()),
    focusedCampaign ? campaignRequests(focusedCampaign.id, requestsPage) : Promise.resolve(null),
  ]).catch(error => {
    console.error("[marketing] campaign clients:", describeDbError(error));
    return [null, null] as const;
  });
  const requestsHref = (id: string, page?: number) => {
    const query = new URLSearchParams({ view: "campaigns", month, campaign: id });
    if (page && page > 1) query.set("requestsPage", String(page));
    return `/admin/marketing?${query}#campaign-${id}`;
  };

  const selectedCampaign = campaigns.find(campaign => campaign.id === params.campaign);
  const selectedKind = selectedCampaign?.platform === "avito"
    ? avitoKinds.find(kind => kind === params.kind) : undefined;
  const avitoIds = new Set(campaigns.filter(campaign => campaign.platform === "avito").map(campaign => campaign.id));
  const avitoPaid = expenses.filter(expense => avitoIds.has(expense.campaign_id));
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

  return <div className="space-y-6">
    <div className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-[#c8ddd7] bg-[#edf6f3] p-4 sm:px-6">
      <div>
        <p className="text-base text-muted">Отчётный месяц</p>
        <p className="text-xl font-semibold text-ink">{periodLabel(month)}</p>
      </div>
      <form action="/admin/marketing" className="flex flex-wrap items-end gap-3" aria-label="Сменить отчётный месяц">
        <input type="hidden" name="view" value={view} />
        {typeof params.period === "string" && <input type="hidden" name="period" value={params.period} />}
        <label className="font-medium">Месяц<select className={selectClass} name="adMonth" defaultValue={month.slice(5)}>
          {monthNames.map((label,index) => <option key={label} value={String(index+1).padStart(2,"0")}>{label}</option>)}
        </select></label>
        <label className="font-medium">Год<select className={selectClass} name="adYear" defaultValue={String(year)}>
          {years.map(value => <option value={value} key={value}>{value}</option>)}
        </select></label>
        <button className={`min-h-12 rounded-lg bg-[#21594d] px-4 font-medium text-white hover:bg-[#173f36] ${marketingButtonMotion}`}>Показать</button>
      </form>
    </div>
    {view === "payments" && <section id="ad-payments" aria-labelledby="ad-payments-title" className="scroll-mt-20 space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="ad-payments-title" className="crm-panel-heading">Оплаты за рекламу</h2>
          <p className="mt-1 text-muted">Финансы и аналитика учитывают расходы по дате оплаты.</p>
        </div>
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div id="add-ad-payment" className="scroll-mt-20 rounded-2xl border border-[#c8ddd7] bg-[#edf6f3] p-4 sm:p-6">
          <h3 className="mb-3 text-lg font-semibold text-ink">Добавить оплату</h3>
          {campaigns.length ? (
            <ExpenseForm key={`${month}:${selectedCampaign?.id ?? ""}:${selectedKind ?? ""}`} id={randomUUID()} campaigns={campaigns}
              month={month} today={today} selectedCampaign={selectedCampaign?.id} selectedKind={selectedKind} />
          ) : <p className="text-muted">Чтобы записать оплату, <Link className={linkClass} href={`/admin/marketing?view=campaigns&month=${month}`}>добавьте кампанию</Link>.</p>}
        </div>
        <div className="rounded-2xl border border-line bg-white p-4 sm:p-6">
          <h3 className="text-lg font-semibold text-ink">{periodLabel(month)}</h3>
          <p className="mt-1">Оплачено <strong className="tabular-nums" data-testid="ad-payment-total">{adMoney(summary.cash ?? 0)}</strong></p>
          {avitoPaid.length > 0 && <div className="mt-4 rounded-lg border border-[#c8ddd7] bg-[#edf6f3] p-3">
            <h4 className="font-semibold text-ink">Оплаты Авито за месяц</h4>
            <dl className="mt-2 space-y-1">
              {([...avitoKinds, "other"] as const).map(kind => {
                const sum = total(avitoPaid.filter(expense => expense.kind === kind).map(expense => Number(expense.amount)));
                if (kind === "other" && sum === null) return null;
                return <div className="flex flex-wrap justify-between gap-x-3" key={kind}>
                  <dt>{adExpenseKinds[kind]}</dt><dd className="font-medium tabular-nums">{adMoney(sum)}</dd>
                </div>;
              })}
            </dl>
          </div>}
          {expenses.length ? (
            <ul className="mt-3 divide-y divide-line border-t border-line">
              {expenses.map(expense => {
                const campaign = campaigns.find(item => item.id === expense.campaign_id);
                return <li key={expense.id} id={`ad-payment-${expense.id}`} className="scroll-mt-20 py-2">
                  <details>
                    <summary className={sectionToggle}>
                      {adMoney(Number(expense.amount))} · {date(expense.paid_on)} · {campaign?.title}
                      {campaign?.platform === "avito" && <span className="block pl-4 text-muted">{adExpenseKinds[expense.kind]}</span>}
                    </summary>
                    <div className="border-l-2 border-line py-2 pl-3">
                      <ExpenseForm key={expense.revision} id={expense.id} month={month} today={today} expense={expense} platform={campaign?.platform} />
                      <div className="mt-4">
                        <MarketingDeleteForm target={{ kind: "expense", id: expense.id, revision: expense.revision }}
                          label="Удалить оплату" confirmation="Удалить оплату? Сумма исчезнет из финансов и аналитики." />
                      </div>
                    </div>
                  </details>
                  {expense.month !== month && <p className="text-muted">Размещение: {periodLabel(expense.month).toLowerCase()}</p>}
                  {expense.description && <p className="break-words text-muted">{expense.description}</p>}
                </li>;
              })}
            </ul>
          ) : <p className="mt-3 text-muted">За этот месяц оплат пока нет.</p>}
        </div>
      </div>
    </section>}

    {view === "results" && <section id="ad-budget" aria-labelledby="ad-budget-title" className="scroll-mt-20 space-y-4">
      <h2 id="ad-budget-title" className="crm-panel-heading">Бюджет и результаты</h2>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {[
          ["План", adMoney(summary.plan)], ["Расход за размещение", adMoney(summary.spend)], ["Остаток", adMoney(portfolioBalance)],
          ["Оплачено площадкам", adMoney(summary.cash)], ["Оплаты клиентов", adMoney(summary.revenue)],
        ].map(([title,value]) => <div key={title} className="min-w-0 rounded-xl border border-[#c8ddd7] bg-white px-4 py-3">
          <dt className="text-muted">{title}</dt><dd className="break-words text-lg font-semibold tabular-nums text-ink">{value}</dd>
        </div>)}
      </dl>
      {platformRows.length ? <details open className="rounded-2xl border border-line bg-white p-4">
        <summary className={sectionToggle}>Результаты по площадкам и кампаниям</summary>
        <div className="hidden overflow-x-auto lg:block" role="region" tabIndex={0} aria-label="Результаты по площадкам и кампаниям">
        <table className="w-full min-w-[800px] border-collapse">
          <thead className="border-b border-line text-muted"><tr>
            <th scope="col" className="px-3 py-2 text-left">Площадка и кампания</th>
            {reportLabels.map(label =>
              <th key={label} scope="col" className={cell}>{label}</th>)}
          </tr></thead>
          {platformRows.map(({platform,items,metrics: row,costsKnown,balanceKnown}) => <tbody className="border-b border-line" key={platform}>
            <tr className="bg-mist font-semibold"><th scope="row" className="px-3 py-2 text-left">{adPlatforms[platform]}</th><Numbers row={row} costsKnown={costsKnown} balanceKnown={balanceKnown} /></tr>
            {items.map(campaign => <tr key={campaign.id}>
              <th scope="row" className="px-3 py-2 text-left font-normal"><Link className={linkClass} href={`/admin/marketing?view=campaigns&month=${month}#campaign-${campaign.id}`}>{campaign.title}</Link></th>
              <Numbers row={metrics.get(campaign.id) ?? empty} />
            </tr>)}
          </tbody>)}
        </table>
      </div>
      <div className="space-y-3 lg:hidden">
        {platformRows.map(({ platform,items,metrics:row,costsKnown,balanceKnown }) => <section className="rounded-md border border-line p-3" key={platform}>
          <h3 className="font-semibold">{adPlatforms[platform]}</h3>
          <MobileNumbers row={row} costsKnown={costsKnown} balanceKnown={balanceKnown} />
          <details className="mt-3 border-t border-line pt-2">
            <summary className={sectionToggle}>Кампании площадки</summary>
            <ul className="divide-y divide-line">
              {items.map(campaign => <li key={campaign.id} className="py-2">
                <Link className={linkClass} href={`/admin/marketing?view=campaigns&month=${month}#campaign-${campaign.id}`}>{campaign.title}</Link>
                <MobileNumbers row={metrics.get(campaign.id) ?? empty} />
              </li>)}
            </ul>
          </details>
        </section>)}
      </div>
      <p className="mt-3 text-muted">Бюджет и стоимость рекламы относятся к месяцу размещения. Сделки и оплаты клиентов показаны по заявкам выбранного месяца. Прочерк означает, что данных для расчёта пока нет.</p>
      </details> : <p className="text-muted">За этот месяц пока нет кампаний или расходов.</p>}
    </section>}

    {view === "campaigns" && <section id="ad-campaigns" aria-labelledby="ad-campaigns-title" className="scroll-mt-20 space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="ad-campaigns-title" className="crm-panel-heading">Кампании</h2>
        <Link className={linkClass} href="/admin/zayavki/novaya">Новая заявка со звонка или из сообщения</Link>
      </div>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <details className="rounded-2xl border border-[#c8ddd7] bg-[#edf6f3] p-4 sm:p-6" open>
          <summary className={`${sectionToggle} text-lg font-semibold`}>Добавить кампанию</summary>
          <CampaignForm id={randomUUID()} today={today} />
        </details>
        <div className="space-y-4">
          {!campaigns.length && <p className="rounded-2xl border border-dashed border-line-strong bg-white p-6 text-muted">Здесь появятся кампании и их бюджеты. Оплаты можно будет записать в разделе «Оплаты».</p>}
          {campaigns.map(campaign => {
            const metric = metrics.get(campaign.id) ?? empty;
            const target = buildTargetUrl({
              slug:campaign.slug,targetPath:campaign.target_path,utmSource:campaign.utm_source,utmMedium:campaign.utm_medium,utmCampaign:campaign.utm_campaign,
            });
            const short = shortLinkPath(campaign.slug);
            return <article key={campaign.id} id={`campaign-${campaign.id}`} className="scroll-mt-20 space-y-3 rounded-2xl border border-line border-l-4 border-l-[#39816f] bg-white p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-muted">{adPlatforms[campaign.platform]}{campaign.placement ? ` · ${campaign.placement}` : ""}</p>
                  <h3 className="mt-1 break-words text-lg font-semibold text-ink">{campaign.title}</h3>
                  <p className="mt-1 text-muted">{services.find(service => service.slug === campaign.service)?.title ?? "Все услуги"}
                    { ` · с ${date(campaign.starts_on)}` }{campaign.ends_on ? ` по ${date(campaign.ends_on)}` : ""}
                    {campaign.published_on ? ` · публикация ${date(campaign.published_on)}` : ""}</p>
                </div>
                <span className="rounded-full bg-mist px-3 py-1 text-ink">{adStatuses[campaign.status]}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <CopyLinkButton url={absoluteUrl(target) ?? target} label={`UTM · ${campaign.title}`} buttonText="Скопировать UTM-ссылку" />
                <CopyLinkButton url={absoluteUrl(short) ?? short} label={`короткая · ${campaign.title}`} buttonText="Скопировать короткую ссылку" />
                {campaign.publication_url && <a className={linkClass} href={campaign.publication_url} target="_blank" rel="noopener noreferrer">Открыть размещение</a>}
              </div>
              <p className="text-muted">{periodLabel(month)} · бюджет {adMoney(metric.plan)} · размещение {adMoney(metric.spend)} · заявок {metric.leads}</p>
              <div className="rounded-lg border border-[#c8ddd7] bg-[#edf6f3] px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>Уникальных клиентов за всё время <strong className="tabular-nums">{clientCounts ? clientCounts.get(campaign.id) ?? 0 : "—"}</strong></span>
                  <div className="flex flex-wrap gap-2">
                    <Link className={expenseLinkClass} href={requestsHref(campaign.id)}>Заявки кампании</Link>
                    <Link className={expenseLinkClass} href={`/admin/zayavki/novaya?campaign=${campaign.id}`}>Новая заявка</Link>
                  </div>
                </div>
                {focusedCampaign?.id === campaign.id && (
                  <div className="mt-2 border-t border-[#c8ddd7] pt-2" aria-label="Связанные заявки" role="region">
                    {!linkedRequests ? <p role="alert">Не удалось загрузить заявки.</p> : linkedRequests.rows.length === 0
                      ? <p className="text-muted">На этой странице связанных заявок нет.</p>
                      : <ul className="divide-y divide-[#c8ddd7]">
                        {linkedRequests.rows.map(request => (
                          <li key={request.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2">
                            <Link className={linkClass} href={`/admin/zayavki/${request.id}`}>{request.name} · № {requestNumberOf(request.id)}</Link>
                            <span className="text-sm text-muted">{formatMoscowDateTime(request.created_at)}</span>
                          </li>
                        ))}
                      </ul>}
                    <div className="flex flex-wrap gap-3">
                      {requestsPage > 1 && <Link className={linkClass} href={requestsHref(campaign.id, requestsPage - 1)}>Назад</Link>}
                      {linkedRequests && linkedRequests.total > requestsPage * campaignRequestsPageSize &&
                        <Link className={linkClass} href={requestsHref(campaign.id, requestsPage + 1)}>Дальше</Link>}
                    </div>
                  </div>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {campaign.platform === "avito" ? <>
                  <Link className={expenseLinkClass} href={expenseLink(month, campaign.id, "avito_subscription")}>Записать оплату подписки</Link>
                  <Link className={expenseLinkClass} href={expenseLink(month, campaign.id, "avito_listing")}>Записать оплату объявлений</Link>
                </> : <Link className={expenseLinkClass} href={expenseLink(month, campaign.id)}>Записать оплату</Link>}
              </div>
              <details className="border-t border-line pt-2">
                <summary className={sectionToggle}>Указать бюджет на месяц</summary>
                <div className="mt-3 max-w-md">
                  <BudgetForm key={`${month}:${metric.plan}`} campaign={campaign.id} month={month} amount={metric.plan} />
                  {metric.plan !== null && <div className="mt-3">
                    <MarketingDeleteForm target={{ kind: "budget", id: campaign.id, month, amount: metric.plan }} label="Удалить бюджет"
                      confirmation={`Удалить план за ${periodLabel(month).toLowerCase()}? Оплаты сохранятся.`} />
                  </div>}
                </div>
              </details>
              <details className="border-t border-line pt-2">
                <summary className={sectionToggle}>Редактировать кампанию</summary>
                <CampaignForm key={campaign.revision} id={campaign.id} campaign={campaign} today={today} />
                <div className="mt-4">
                  <MarketingDeleteForm target={{ kind: "campaign", id: campaign.id, revision: campaign.revision }}
                    label="Удалить кампанию" confirmation={`Удалить «${campaign.title}» вместе с бюджетами, оплатами и короткой ссылкой? Заявки сохранятся.`} />
                </div>
              </details>
            </article>;
          })}
        </div>
      </div>
    </section>}
  </div>;
}
