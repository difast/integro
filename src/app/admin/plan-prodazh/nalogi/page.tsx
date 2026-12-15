import type { Metadata } from "next";
import Link from "next/link";
import { requireAdminPage } from "@/lib/admin/auth";
import { describeDbError } from "@/lib/db";
import { FinanceNav } from "@/components/admin/sales-plan/FinanceNav";
import { AddTaxEventForm, EditTaxEventForm, ReimportTaxForm, TaxSettingsForm, UploadTaxDocument } from "@/components/admin/tax-calendar/forms";
import { defaultFormulas, formulaName } from "@/lib/tax-calendar/calculation";
import { conditions, documentKinds, kinds, rubles, taxDate, taxPath, taxStatuses, taxTitle, type TaxStatus } from "@/lib/tax-calendar/model";
import { getTaxEvent, getTaxSettings, importMetadata, listTaxEvents, taxAmounts } from "@/lib/tax-calendar/repository";
import { taxSources } from "@/lib/tax-calendar/sources";

export const metadata: Metadata = { title: "Налоги и отчётность" };

const pageSize = 24;
const statusClass: Record<TaxStatus, string> = {
  review: "bg-mist text-ink", expected: "bg-mist text-ink", overdue: "bg-red-50 text-danger",
  paid: "bg-emerald-50 text-emerald-900", filed: "bg-emerald-50 text-emerald-900", excluded: "bg-mist text-muted",
};
const dateLabel = (date: string) => date.split("-").reverse().join(".");
const control = "mt-1 block min-h-9 w-full rounded-[var(--radius-control)] border border-line-strong bg-white px-2 text-sm text-ink";
const link = "font-medium text-bronze-deep underline underline-offset-2";

export default async function TaxesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminPage();
  const params = await searchParams;
  const today = taxDate();
  const month = typeof params.month === "string" && /^202[678]-(0[1-9]|1[0-2])$/.test(params.month) ? params.month : "";
  const selected = typeof params.event === "string" && /^[a-z0-9_:.-]{1,100}$/.test(params.event) ? params.event : "";
  const detailResult = selected ? await getTaxEvent(selected).catch(error => {
    console.error("[tax] detail:", describeDbError(error));
    return undefined;
  }) : null;
  const detail = detailResult ?? null;
  const requestedYear = params.year ?? (month && month.slice(0, 4)) ?? "";
  const detailYear = detail?.event.period.slice(0, 4);
  const year = requestedYear === "2026" || requestedYear === "2027" ? requestedYear
    : detailYear === "2026" || detailYear === "2027" ? detailYear
      : today.startsWith("2026") ? "2026" : "2027";
  const status = typeof params.status === "string" && Object.hasOwn(taxStatuses, params.status) ? params.status : "";
  const kind = typeof params.kind === "string" && Object.hasOwn(kinds, params.kind) ? params.kind : "";
  const requestedPage = typeof params.page === "string" && /^\d{1,4}$/.test(params.page) ? Number(params.page) : 1;
  const monthFilter = month.startsWith(year) || (year === "2027" && month.startsWith("2028")) ? month : "";
  const navPeriod = monthFilter || (today.startsWith(year) ? today.slice(0, 7) : `${year}-01`);

  const url = (page: number, event?: string) => {
    const query = new URLSearchParams({ year });
    if (monthFilter) query.set("month", monthFilter);
    if (status) query.set("status", status);
    if (kind) query.set("kind", kind);
    if (page > 1) query.set("page", String(page));
    if (event) query.set("event", event);
    return `${taxPath}?${query.toString()}${event ? "#obligation" : ""}`;
  };

  const calendar = await Promise.all([listTaxEvents(year), getTaxSettings(year), getTaxSettings(String(Number(year) - 1))]).catch(error => {
    console.error("[tax] load:", describeDbError(error));
    return null;
  });
  if (!calendar || detailResult === undefined) {
    return <div className="container-page mt-6 space-y-3"><FinanceNav period={navPeriod} view="taxes" /><p role="alert" className="crm-panel p-4">Календарь временно недоступен. Обновите страницу позже.</p></div>;
  }
  const [events, settings, prior] = calendar;
  const settingsFor = (period: string) => period.startsWith(year) ? settings : prior;
  const rows = events.map(event => ({ event, ...taxAmounts(event, settingsFor(event.period), today) }));
  const debts = rows.filter(({ debt }) => debt !== null);
  const filtered = rows.filter(row => (!status || row.status === status) && (!kind || row.event.kind === kind) &&
    (!monthFilter || row.event.due.startsWith(monthFilter)));
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(pages, Math.max(1, requestedPage));
  const data = detail ? taxAmounts(detail.event, settingsFor(detail.event.period), today) : null;
  const selectedFormula = detail ? formulaName(detail.event.formula) : null;
  const expression = detail && selectedFormula ? settingsFor(detail.event.period).formulas[selectedFormula] : null;
  const customFormula = Boolean(selectedFormula && expression && expression !== defaultFormulas[selectedFormula]);

  return (
    <div className="container-page mt-3 min-w-0 space-y-4 pb-8 lg:mt-6">
      <header>
        <h1 className="crm-page-title">Финансы</h1>
        <FinanceNav period={navPeriod} view="taxes" />
      </header>
      <section className="crm-panel space-y-3 p-4">
        <h2 className="crm-panel-heading">Налоги и отчётность</h2>
      <p className="text-sm text-muted">Календарь на 2026–2027 годы, включая сроки сдачи за 2027 год в 2028 году. По проверенным открытым обязательствам CRM напоминает за 14, 7, 3 и 1 день.</p>
        <form action={taxPath} className="grid items-end gap-2 sm:grid-cols-5">
          <label className="text-sm font-medium">Месяц срока<input className={control} name="month" type="month" min="2026-01" max="2028-03" defaultValue={monthFilter} /></label>
          <label className="text-sm font-medium">Год<select className={control} name="year" defaultValue={year}>
            <option value="2026">2026</option><option value="2027">2027</option>
          </select></label>
          <label className="text-sm font-medium">Статус<select className={control} name="status" defaultValue={status}>
            <option value="">Все</option>{Object.entries(taxStatuses).map(([key,label]) => <option value={key} key={key}>{label}</option>)}
          </select></label>
          <label className="text-sm font-medium">Тип<select className={control} name="kind" defaultValue={kind}>
            <option value="">Все</option>{Object.entries(kinds).map(([key,label]) => <option value={key} key={key}>{label}</option>)}
          </select></label>
          <button className="min-h-9 rounded-[var(--radius-control)] bg-dark px-3 text-sm font-medium text-white">Применить</button>
        </form>
        {monthFilter && <p className="text-sm text-muted">Месяц срока {monthFilter} · <Link className={link} href={`${taxPath}?year=${year}`}>Показать весь год</Link></p>}
      </section>

      <section className="crm-panel space-y-2 p-4" aria-label="Подтверждённая задолженность">
        <h3 className="crm-panel-heading">Подтверждённая задолженность</h3>
        {debts.length ? <><p className="text-sm font-semibold">{rubles(debts.reduce((sum, row) => sum + Math.round((row.debt ?? 0) * 100), 0) / 100)}</p><ul className="space-y-1 text-sm">{debts.map(({ event, debt }) => <li key={event.id}>
          <Link className={link} href={url(page,event.id)}>{taxTitle(event)} · {event.period}</Link> · {rubles(debt)} по сверке от {dateLabel(event.checked_on!)}
        </li>)}</ul></> : <p className="text-sm text-muted">За выбранный год нет записей о подтверждённой задолженности.</p>}
      </section>

      {detail && data && <section id="obligation" className="crm-panel scroll-mt-16 space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="crm-panel-heading">{taxTitle(detail.event)} · {detail.event.period}</h3>
          <Link href={url(page)} className={link}>Закрыть карточку</Link>
        </div>
        <p className="text-sm text-muted">{detail.event.agency} · {kinds[detail.event.kind]} · {taxStatuses[data.status]}</p>
        <p className="text-sm">Условие применения — {conditions[detail.event.condition] ?? detail.event.condition}.</p>
        <p className="text-sm">Срок из календаря {dateLabel(detail.event.source_due)}. {detail.event.source_note}</p>
        {detail.event.kind !== "report" && <p className="text-sm">
          Расчёт {rubles(data.computed)} · План {rubles(data.plan)}
          {detail.event.kind === "payment" && ` · Факт ${rubles(data.actual)}`}.
          {detail.event.source_amount !== null && ` Ориентир из JSON ${rubles(Number(detail.event.source_amount))}.`}
        </p>}
        <details className="border-y border-line py-3" open>
          <summary className="cursor-pointer text-sm font-semibold">Срок, исполнение и расчёт</summary>
          <EditTaxEventForm event={detail.event} customFormula={customFormula} />
        </details>
        <section className="space-y-3">
          <h4 className="crm-panel-heading">Документы к обязательству</h4>
          {detail.documents.length > 0 && <ul className="space-y-1 text-sm">{detail.documents.map(file => <li key={file.id} className="break-words">
            {documentKinds[file.kind]} · <a className={link} href={`/api/admin/tax-documents/${file.id}`}>{file.name}</a>
          </li>)}</ul>}
          <UploadTaxDocument key={detail.event.id} eventId={detail.event.id} />
        </section>
      </section>}

      <section className="crm-panel p-4">
        <h3 className="crm-panel-heading">События · {filtered.length}</h3>
        {!filtered.length && <p className="mt-2 text-sm text-muted">По выбранным параметрам событий нет.</p>}
        <ul className="mt-2 divide-y divide-line">
          {filtered.slice((page - 1) * pageSize, page * pageSize).map(({ event, status, plan, actual }) => (
            <li key={event.id} className="grid items-start gap-1 py-2 text-sm sm:grid-cols-[6rem_minmax(0,1fr)_10rem_10rem] sm:gap-3">
              <time dateTime={event.due} className="tabular-nums text-ink">{dateLabel(event.due)}</time>
              <div className="min-w-0">
                <Link className={`break-words ${link}`} href={url(page,event.id)}>{taxTitle(event)}</Link>
                <p className="text-xs text-muted">{event.period} · {event.agency} · {kinds[event.kind]}</p>
              </div>
              <span className={`w-fit rounded-[var(--radius-control)] px-2 py-0.5 text-xs ${statusClass[status]}`}>{taxStatuses[status]}</span>
              {event.kind === "payment" && <span className="text-xs text-muted">План {rubles(plan)} · факт {rubles(actual)}</span>}
            </li>
          ))}
        </ul>
        {pages > 1 && <nav className="mt-3 flex flex-wrap gap-4 text-sm" aria-label="Страницы календаря">
          {page > 1 && <Link className={link} href={url(page-1)}>Назад</Link>}
          <span>{page} из {pages}</span>
          {page < pages && <Link className={link} href={url(page+1)}>Далее</Link>}
        </nav>}
      </section>

      <details className="crm-panel p-4"><summary className="crm-panel-heading cursor-pointer">Добавить обязательство</summary><AddTaxEventForm year={year} /></details>
      <details className="crm-panel p-4">
        <summary className="crm-panel-heading cursor-pointer">Ставки, МРОТ и формулы · {year}</summary>
        <TaxSettingsForm key={year} year={year} settings={settings} />
      </details>
      <details className="crm-panel space-y-3 p-4">
        <summary className="crm-panel-heading cursor-pointer">Импорт и источники проверки</summary>
      <p className="text-sm text-muted">Источник от {dateLabel(importMetadata.asOf)} · {importMetadata.count} событий и переходный отчёт о СОУТ и медосмотрах. Повторный импорт обновляет исходные поля по ID и сохраняет суммы, сверки и документы.</p>
      <p className="text-sm text-muted">НДФЛ за 23–31 декабря 2026 перечисляется до 30 декабря. Единые взносы за декабрь уплачиваются до 28 января. Взнос на травматизм за декабрь 2026 уплачивается до 15 января, а с января 2027 действует срок до 28-го числа следующего месяца с переносами. Сроки 2028 и применимость НДС, ЕФС-1 и других условных событий подтвердите по ситуации компании.</p>
        <ul className="space-y-1 text-sm">{taxSources.map(source => <li key={source.url}><a href={source.url} className={link} target="_blank" rel="noopener noreferrer">{source.label}</a></li>)}</ul>
        <ReimportTaxForm />
      </details>
    </div>
  );
}
