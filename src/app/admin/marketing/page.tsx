import type { Metadata } from "next";
import Link from "next/link";
import { BarChart3, Link2, Megaphone, Wallet, type LucideIcon } from "lucide-react";
import { requireOwnerPage } from "@/lib/admin/auth";
import { describeDbError } from "@/lib/db";
import { shortLinkPath } from "@/lib/marketing/links";
import { clicksByDay, listLinkStats } from "@/lib/marketing/repository";
import { formatMoscowDateTime } from "@/lib/requests/csv";
import { absoluteUrl } from "@/lib/site";
import { parseStatsPeriod, statsPeriods } from "@/lib/stats/clicks";
import { CopyLinkButton, CreateLinkForm, ToggleLinkForm } from "@/components/admin/MarketingLinkControls";
import { marketingButtonMotion } from "@/components/admin/marketing/styles";
import { CampaignWorkspace } from "@/components/admin/marketing/CampaignWorkspace";
import { MarketingDeleteForm } from "@/components/admin/marketing/CampaignForms";

export const metadata: Metadata = { title: "Маркетинг" };

type SearchParams = Record<string, string | string[] | undefined>;
type Props = { searchParams: Promise<SearchParams> };
const views = ["campaigns", "payments", "results", "links"] as const;
type View = (typeof views)[number];
const sections: Record<View, { title: string; icon: LucideIcon }> = {
  campaigns: { title: "Кампании", icon: Megaphone },
  payments: { title: "Оплаты", icon: Wallet },
  results: { title: "Результаты", icon: BarChart3 },
  links: { title: "Короткие ссылки", icon: Link2 },
};

function marketingUrl(params: SearchParams, view: View, period?: string) {
  const next = new URLSearchParams({ view });
  for (const key of ["month", "adMonth", "adYear", "period"]) {
    const value = params[key];
    if (typeof value === "string") next.set(key, value);
  }
  if (period) next.set("period", period);
  return `/admin/marketing?${next}`;
}

export default async function AdminMarketingPage({ searchParams }: Props) {
  await requireOwnerPage();
  const params = await searchParams;
  const view = views.find(item => item === params.view) ?? "campaigns";

  return (
    <div className="container-page mt-8 space-y-6 lg:mt-10">
      <header className="overflow-hidden rounded-[1.5rem] bg-[#173f36] text-white">
        <div className="flex items-center gap-4 px-5 py-6 sm:px-8 sm:py-8">
          <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-white/15 sm:size-14">
            <Megaphone aria-hidden="true" className="size-6" />
          </span>
          <div>
            <h1 className="text-2xl font-semibold text-white sm:text-3xl">Маркетинг</h1>
            <p className="mt-1 text-base text-[#d2e9e2]">Кампании, рекламные расходы и заявки по площадкам</p>
          </div>
        </div>
        <nav aria-label="Разделы маркетинга" className="grid grid-cols-2 gap-1 border-t border-white/20 bg-black/10 p-2 sm:grid-cols-4">
          {views.map(item => {
            const { title, icon: Icon } = sections[item];
            return (
              <Link key={item} href={marketingUrl(params, item)} aria-current={view === item ? "page" : undefined}
                className={`flex min-h-12 items-center gap-2 rounded-xl px-3 text-base font-medium text-white hover:bg-white/10 focus-visible:outline-white aria-[current=page]:bg-[#e2f2ed] aria-[current=page]:text-[#173f36] sm:justify-center ${marketingButtonMotion}`}>
                <Icon aria-hidden="true" className="size-4 shrink-0" />
                {title}
              </Link>
            );
          })}
        </nav>
      </header>

      {view === "links" ? <MarketingLinks params={params} /> : <CampaignWorkspace params={params} view={view} />}
    </div>
  );
}

async function MarketingLinks({ params }: { params: SearchParams }) {
  const period = parseStatsPeriod(params.period);
  const data = await Promise.all([listLinkStats(period.days), clicksByDay(period.days)]).catch(error => {
    console.error("[admin] failed to load marketing stats:", describeDbError(error));
    return null;
  });
  if (!data) return <p role="alert" className="rounded-xl bg-white p-5">Статистика ссылок временно недоступна.</p>;
  const [links, days] = data;
  const totals = links.reduce(
    (sum, link) => ({ clicks: sum.clicks + link.clicks, requests: sum.requests + link.requests, won: sum.won + link.won }),
    { clicks: 0, requests: 0, won: 0 },
  );
  const daily = new Map<string, typeof days>();
  for (const entry of days) {
    const existing = daily.get(entry.day);
    if (existing) existing.push(entry);
    else daily.set(entry.day, [entry]);
  }
  const titles = new Map(links.map(link => [link.id, link.title]));

  return (
    <section id="links-title" className="space-y-5" aria-labelledby="marketing-links-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="marketing-links-heading" className="crm-panel-heading">Короткие ссылки</h2>
        <nav aria-label="Период статистики ссылок" className="flex flex-wrap gap-2">
          {statsPeriods.map(item => (
            <Link key={item.value} href={marketingUrl(params, "links", item.value)}
              aria-current={item.value === period.value ? "page" : undefined}
              className="inline-flex min-h-11 items-center rounded-lg border border-line bg-white px-3 text-base font-medium aria-[current=page]:border-[#21594d] aria-[current=page]:bg-[#21594d] aria-[current=page]:text-white">
              {item.label}
            </Link>
          ))}
        </nav>
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <section aria-labelledby="new-link-heading" className="rounded-2xl border border-[#c8ddd7] bg-[#edf6f3] p-4 sm:p-6">
          <h3 id="new-link-heading" className="text-lg font-semibold">Новая ссылка</h3>
          <p className="mb-4 mt-1 text-muted">Для каждой площадки или публикации создайте свой короткий адрес. CRM свяжет переходы с заявками по UTM-меткам.</p>
          <CreateLinkForm />
        </section>

        <div className="min-w-0 space-y-4">
          <dl className="grid grid-cols-3 gap-2 rounded-xl border border-line bg-white p-4">
            <div><dt className="text-muted">Переходы</dt><dd data-testid="marketing-clicks-total" className="text-xl font-semibold tabular-nums">{totals.clicks}</dd></div>
            <div><dt className="text-muted">Заявки</dt><dd className="text-xl font-semibold tabular-nums">{totals.requests}</dd></div>
            <div><dt className="text-muted">Сделки</dt><dd className="text-xl font-semibold tabular-nums">{totals.won}</dd></div>
          </dl>
          {links.length === 0 && <p className="rounded-2xl border border-dashed border-line-strong bg-white p-6 text-muted">Ссылок пока нет. Добавьте короткую ссылку или создайте рекламную кампанию.</p>}
          {links.map(link => {
            const path = shortLinkPath(link.slug);
            const url = absoluteUrl(path) ?? path;
            const conversion = link.clicks > 0 ? `${(100 * link.requests / link.clicks).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} %` : "—";
            return (
              <article key={link.id} data-testid={`marketing-row-${link.slug}`} className="space-y-3 rounded-2xl border border-line bg-white p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="break-words text-lg font-semibold">{link.title}</h3>
                    <p className="break-words text-muted">{link.utmSource}{link.utmCampaign ? ` / ${link.utmCampaign}` : ""}{link.ownerLabel ? ` · ${link.ownerLabel}` : ""}</p>
                  </div>
                  <span className="rounded-lg bg-[#edf6f3] px-2.5 py-1 text-[#21594d]">{link.active ? "Работает" : "Отключена"}</span>
                </div>
                <div className="rounded-lg bg-mist px-3 py-2">
                  <p className="break-all font-medium">{url}</p>
                  <p className="break-all text-muted">Страница назначения: {link.targetPath}</p>
                  {link.lastClickAt && <p className="text-muted">Последний переход: {formatMoscowDateTime(link.lastClickAt)}</p>}
                </div>
                <dl className="grid grid-cols-2 gap-2 border-y border-line py-3 sm:grid-cols-3">
                  <div><dt className="text-muted">Переходы</dt><dd data-testid={`marketing-clicks-${link.slug}`} className="font-semibold">{link.clicks}</dd></div>
                  <div><dt className="text-muted">Заявки</dt><dd data-testid={`marketing-requests-${link.slug}`} className="font-semibold">{link.requests}</dd></div>
                  <div><dt className="text-muted">Конверсия</dt><dd className="font-semibold">{conversion}</dd></div>
                  <div><dt className="text-muted">Сделки</dt><dd className="font-semibold">{link.won}</dd></div>
                  <div><dt className="text-muted">Оплаты клиентов</dt><dd className="font-semibold">{link.paid.toLocaleString("ru-RU", { maximumFractionDigits: 2 })} ₽</dd></div>
                </dl>
                <div className="flex flex-wrap items-start gap-2">
                  <CopyLinkButton url={url} label={link.title} />
                  <ToggleLinkForm id={link.id} active={link.active} title={link.title} />
                  {link.campaignId
                    ? <Link className="inline-flex min-h-11 items-center px-2 font-medium text-[#21594d] underline" href={`${marketingUrl(params, "campaigns")}#campaign-${link.campaignId}`}>К кампании</Link>
                    : <MarketingDeleteForm target={{ kind: "link", id: link.id }} label="Удалить ссылку"
                        confirmation={`Удалить «${link.title}» и историю её переходов? Короткий адрес будет вести на главную.`} />}
                </div>
              </article>
            );
          })}
          {daily.size > 0 && <details className="rounded-2xl border border-line bg-white p-4 sm:p-5">
            <summary className="cursor-pointer text-lg font-semibold">Переходы по дням</summary>
            <dl className="mt-3 divide-y divide-line">
              {[...daily].map(([day, entries]) => (
                <div key={day} className="grid gap-1 py-2 sm:grid-cols-[8rem_1fr]">
                  <dt className="font-medium">{day.split("-").reverse().join(".")}</dt>
                  <dd><ul>{entries.map(entry => <li className="break-words text-muted" key={entry.linkId}>{titles.get(entry.linkId)} · {entry.count}</li>)}</ul></dd>
                </div>
              ))}
            </dl>
          </details>}
        </div>
      </div>
    </section>
  );
}
