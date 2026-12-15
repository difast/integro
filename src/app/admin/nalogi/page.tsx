import type { Metadata } from "next";
import Link from "next/link";
import { requireAdminPage } from "@/lib/admin/auth";
import { describeDbError } from "@/lib/db";
import { monthNames, periodLabel, shiftPeriod } from "@/lib/sales-plan/period";
import { AddTaxEventForm, EditTaxEventForm, ReimportTaxForm, TaxSettingsForm, UploadTaxDocument } from "@/components/admin/tax-calendar/forms";
import { control } from "@/components/admin/tax-calendar/styles";
import { MonthCalendar } from "@/components/admin/tax-calendar/MonthCalendar";
import { PaymentHistory } from "@/components/admin/tax-calendar/PaymentHistory";
import { defaultFormulas, formulaDescription, formulaName } from "@/lib/tax-calendar/calculation";
import {
  conditions, dateLabel, documentKinds, isTaxDate, kinds, rubles, taxDate, taxPath, taxPaymentTotal, taxPeriodLabel, taxStatuses, taxTitle, type TaxStatus,
} from "@/lib/tax-calendar/model";
import { getTaxEvent, getTaxPaymentHistory, getTaxSettings, importMetadata, listTaxDebts, listTaxEvents, taxAmounts } from "@/lib/tax-calendar/repository";
import { taxSources } from "@/lib/tax-calendar/sources";

export const metadata: Metadata = { title: "Налоги и отчётность" };

const statusStyle: Record<TaxStatus, string> = {
  review: "bg-amber-50 text-amber-950", expected: "bg-mist text-dark", overdue: "bg-red-50 text-red-900",
  paid: "bg-emerald-50 text-emerald-900", filed: "bg-emerald-50 text-emerald-900", excluded: "bg-mist text-muted",
};
const link = "font-medium text-bronze-deep underline underline-offset-2 hover:text-dark";
const monthValid = (value: unknown): value is string => typeof value === "string" && /^20\d{2}-(0[1-9]|1[0-2])$/.test(value) && value >= "2026-01";

function Status({ value }: { value: TaxStatus }) {
  return <span className={`inline-flex w-fit rounded-full px-2.5 py-1 text-xs font-medium ${statusStyle[value]}`}>{taxStatuses[value]}</span>;
}

export default async function TaxesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminPage();
  const params = await searchParams;
  const today = taxDate();
  const id = typeof params.event === "string" && /^[a-z0-9_:.-]{1,100}$/.test(params.event) ? params.event : null;
  const detail = id ? await getTaxEvent(id).catch(error => {
    console.error("[tax] detail:", describeDbError(error));
    return undefined;
  }) : null;
  const dueMonth = detail?.event.due.slice(0, 7);
  const current = today.slice(0, 7) < "2026-01" ? "2026-01" : today.slice(0, 7);
  const picked = typeof params.calendarYear === "string" && typeof params.calendarMonth === "string"
    ? `${params.calendarYear}-${params.calendarMonth}` : "";
  const month = monthValid(picked) ? picked : monthValid(params.month) ? params.month : monthValid(dueMonth) ? dueMonth :
    (params.year === "2026" || params.year === "2027") && !current.startsWith(params.year) ? `${params.year}-01` : current;
  const year = month.slice(0, 4);
  const yearOptions = Array.from({ length: Math.max(2028, Number(year), Number(current.slice(0, 4))) - 2025 }, (_, i) => 2026 + i);
  const ruleYear = year === "2026" ? "2026" : "2027";
  const settingsYear = params.settings === "2026" || params.settings === "2027" ? params.settings : ruleYear;
  const day = typeof params.day === "string" && params.day.startsWith(month) && isTaxDate(params.day) ? params.day : "";
  const kind = typeof params.kind === "string" && Object.hasOwn(kinds, params.kind) ? params.kind : "";
  const filterStatus = typeof params.status === "string" && Object.hasOwn(taxStatuses, params.status) ? params.status : "";

  function url(options: { month?: string; day?: string; event?: string; anchor?: string } = {}) {
    const query = new URLSearchParams({ month: options.month ?? month });
    if (options.day) query.set("day", options.day);
    if (kind) query.set("kind", kind);
    if (filterStatus) query.set("status", filterStatus);
    if (options.event) query.set("event", options.event);
    return `${taxPath}?${query.toString()}${options.anchor ? `#${options.anchor}` : ""}`;
  }

  const data = await Promise.all([
    listTaxEvents(month), getTaxPaymentHistory(year), listTaxDebts(today), getTaxSettings("2025"), getTaxSettings("2026"), getTaxSettings("2027"),
  ]).catch(error => {
    console.error("[tax] load:", describeDbError(error));
    return null;
  });
  if (!data || detail === undefined) {
    return <div className="container-page space-y-4 py-6">
      <h1 className="crm-page-title">Налоги и отчётность</h1>
      <p role="alert" className="crm-panel p-4">Раздел временно недоступен. Обновите страницу позже.</p>
    </div>;
  }

  const [events, history, debts, rules2025, rules2026, rules2027] = data;
  const rulesFor = (period: string) => period.startsWith("2027") ? rules2027 : period.startsWith("2026") ? rules2026 : rules2025;
  const rows = events.map(event => ({ event, ...taxAmounts(event, rulesFor(event.period), today) }));
  const monthly = rows.filter(row => row.status !== "excluded");
  const filtered = rows.filter(row => (!kind || row.event.kind === kind) &&
    (filterStatus ? row.status === filterStatus : row.status !== "excluded"));
  const agenda = day ? filtered.filter(row => row.event.due === day) : filtered;
  const dates: Record<string, { href: string; statuses: TaxStatus[] }> = {};
  for (const row of filtered) {
    const due = row.event.due;
    const entry = dates[due] ??= { href: url({ day: due, anchor: "agenda" }), statuses: [] };
    entry.statuses.push(row.status);
  }
  const debtTotal = debts.reduce((sum, event) => sum + Math.round(Number(event.debt_amount) * 100), 0) / 100;
  const paidAmount = taxPaymentTotal(history.find(item => item.period === month)!);
  const amounts = detail ? taxAmounts(detail.event, rulesFor(detail.event.period), today) : null;
  const formula = detail ? formulaName(detail.event.formula) : null;
  const expression = detail && formula ? rulesFor(detail.event.period).formulas[formula] : null;

  function eventRow({ event, status, plan, actual }: (typeof rows)[number]) {
    return (
      <li key={event.id} className="space-y-1.5 py-3">
        <div className="flex flex-wrap items-start justify-between gap-1.5">
          <Link className={link} href={url({ day, event: event.id, anchor: "obligation" })}>{taxTitle(event)}</Link>
          <Status value={status} />
        </div>
        <p className="text-xs text-muted">
          {!day && <><time dateTime={event.due}>{dateLabel(event.due)}</time> · </>}
          {event.agency} · {kinds[event.kind]} · {taxPeriodLabel(event.period)}
        </p>
        {event.kind === "payment" && <p className="text-xs text-muted">План <strong className="font-medium text-ink">{rubles(plan)}</strong> · Оплата <strong className="font-medium text-ink">{rubles(actual)}</strong></p>}
      </li>
    );
  }

  return (
    <div className="container-page min-w-0 space-y-4 py-5 lg:py-7">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="crm-page-title">Налоги и отчётность</h1>
        <form action={taxPath} className="flex max-w-full flex-wrap items-end gap-2">
          <label className="min-w-0 text-sm font-medium">Месяц
            <select className={control} name="calendarMonth" defaultValue={month.slice(5)}>
              {monthNames.map((name, index) => <option key={name} value={String(index + 1).padStart(2, "0")}>{name}</option>)}
            </select>
          </label>
          <label className="min-w-0 text-sm font-medium">Год
            <select className={control} name="calendarYear" defaultValue={year}>
              {yearOptions.map(value => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <button className="min-h-9 shrink-0 rounded-[var(--radius-control)] bg-dark px-3 text-sm font-medium text-white">Показать</button>
        </form>
      </header>

      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          { title: "Обязательств в месяце", value: monthly.length },
          { title: "Требуют проверки", value: monthly.filter(row => row.status === "review").length },
          { title: "Уплачено за месяц", value: paidAmount === null ? "Нет данных" : rubles(paidAmount), anchor: "tax-history-title" },
          { title: "Подтверждённый долг", value: debts.length ? rubles(debtTotal) : "Нет записей" },
        ].map(({ title, value, anchor }) => <div key={title} className="crm-panel min-w-0 px-3 py-2.5 sm:px-4">
          <dt className="text-xs text-muted sm:text-sm">{anchor ? <a href={`#${anchor}`} className={link}>{title}</a> : title}</dt>
          <dd className="mt-1 break-words text-base font-semibold tabular-nums text-ink sm:text-lg">{value}</dd>
        </div>)}
      </dl>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <MonthCalendar month={month} today={today} day={day} dates={dates} allDays={url({ anchor: "agenda" })}
          previous={month > "2026-01" ? url({ month: shiftPeriod(month, -1) }) : null}
          next={month < "2099-12" ? url({ month: shiftPeriod(month, 1) }) : null} />

        <section id="agenda" className="crm-panel min-w-0 scroll-mt-16 p-4 sm:p-5" aria-labelledby="tax-agenda-title">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="crm-panel-heading" id="tax-agenda-title">Обязательства</h2>
              <p className="mt-1 text-sm capitalize text-muted">{day ? dateLabel(day) : periodLabel(month)} · {agenda.length}</p>
            </div>
            {day && <Link className={link} href={url({ anchor: "agenda" })}>Весь месяц</Link>}
          </div>
          <form action={taxPath} className="mt-3 grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
            <input type="hidden" name="month" value={month} />
            {day && <input type="hidden" name="day" value={day} />}
            <label className="min-w-0 text-xs font-medium">Статус
              <select name="status" className={control} defaultValue={filterStatus}>
                <option value="">Кроме неприменимых</option>
                {Object.entries(taxStatuses).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
              </select>
            </label>
            <label className="min-w-0 text-xs font-medium">Тип
              <select name="kind" className={control} defaultValue={kind}>
                <option value="">Все типы</option>
                {Object.entries(kinds).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
              </select>
            </label>
            <button className="col-span-full min-h-9 rounded-[var(--radius-control)] border border-line-strong px-3 text-sm font-medium text-ink hover:bg-mist sm:col-span-1">Применить</button>
          </form>
          {agenda.length ? <>
            <ul className="mt-2 divide-y divide-line">{agenda.slice(0, 6).map(eventRow)}</ul>
            {agenda.length > 6 && <details className="border-t border-line pt-3">
              <summary className="cursor-pointer text-sm font-medium text-ink">Ещё {agenda.length - 6}</summary>
              <ul className="divide-y divide-line">{agenda.slice(6).map(eventRow)}</ul>
            </details>}
          </> : <p className="mt-4 text-sm text-muted">По выбранным параметрам обязательств нет.</p>}
        </section>
      </div>

      {detail && amounts && <section id="obligation" className="crm-panel scroll-mt-16 space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="crm-panel-heading">{taxTitle(detail.event)}</h2>
            <p className="mt-1 text-sm text-muted">{taxPeriodLabel(detail.event.period)} · {detail.event.agency} · {kinds[detail.event.kind]}</p>
          </div>
          <Link href={url({ day, anchor: "agenda" })} className={link}>Закрыть карточку</Link>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Status value={amounts.status} />
          <span className="tabular-nums">Срок <time dateTime={detail.event.due}>{dateLabel(detail.event.due)}</time></span>
          {!detail.event.deadline_source && <span className="text-muted">Срок требует проверки</span>}
        </div>
        <p className="text-sm text-muted">{conditions[detail.event.condition] ?? "Уточните, применяется ли обязательство к компании"}.</p>
        {detail.event.source_note && <p className="text-sm text-muted">{detail.event.source_note}</p>}
        {detail.event.kind !== "report" && <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            { label: "По расчёту", value: amounts.computed }, { label: "План", value: amounts.plan },
            ...(detail.event.kind === "payment" ? [{ label: "Уплачено", value: amounts.actual }] : []),
            ...(detail.event.source_amount === null ? [] : [{ label: "Ориентир из календаря", value: Number(detail.event.source_amount) }]),
          ].map(({ label, value }) => <div key={label} className="rounded-[var(--radius-control)] bg-mist px-3 py-2">
            <dt className="text-xs text-muted">{label}</dt><dd className="font-semibold tabular-nums text-ink">{rubles(value)}</dd>
          </div>)}
        </dl>}
        <details className="border-y border-line py-3" open>
          <summary className="cursor-pointer text-sm font-semibold">Срок, исполнение и расчёт</summary>
          <EditTaxEventForm key={detail.event.id} event={detail.event} customFormula={Boolean(formula && expression && expression !== defaultFormulas[formula])}
            description={formula && expression && expression !== defaultFormulas[formula] ? "Применяется формула из настроек." : formula ? formulaDescription[formula] : undefined} />
        </details>
        <section className="space-y-3">
          <h3 className="crm-panel-heading">Документы к обязательству</h3>
          {detail.documents.length > 0 && <ul className="space-y-1 text-sm">{detail.documents.map(file => <li key={file.id} className="break-words">
            {documentKinds[file.kind]} · <a className={link} href={`/api/admin/tax-documents/${file.id}`}>{file.name}</a>
          </li>)}</ul>}
          <UploadTaxDocument key={detail.event.id} eventId={detail.event.id} />
        </section>
      </section>}

      <PaymentHistory key={month} months={history} month={month} />

      {debts.length > 0 && <section className="crm-panel space-y-2 p-4 sm:p-5" aria-label="Подтверждённая задолженность">
        <h2 className="crm-panel-heading">Подтверждённая задолженность</h2>
        <ul className="divide-y divide-line text-sm">{debts.map(event => <li key={event.id} className="py-2">
          <Link className={link} href={url({ month: event.due.slice(0, 7), event: event.id, anchor: "obligation" })}>{taxTitle(event)} · {taxPeriodLabel(event.period)}</Link>
          <span className="text-muted"> · {rubles(Number(event.debt_amount))} по сверке от {dateLabel(event.checked_on!)}</span>
        </li>)}</ul>
      </section>}

      <div className="grid items-start gap-3 lg:grid-cols-2">
        <details className="crm-panel p-4"><summary className="crm-panel-heading cursor-pointer">Добавить обязательство</summary><AddTaxEventForm year={ruleYear} /></details>
        <details className="crm-panel p-4" open={Boolean(params.settings)}>
          <summary className="crm-panel-heading cursor-pointer">Настройки расчётов</summary>
          <nav className="mt-3 flex gap-2 text-sm" aria-label="Год налоговых настроек">
            {["2026", "2027"].map(value => <Link key={value} aria-current={value === settingsYear ? "page" : undefined}
              className="rounded-md border border-line px-3 py-1.5 aria-[current=page]:bg-mist"
              href={`${url({ day })}&settings=${value}#tax-settings`}>{value}</Link>)}
          </nav>
          <div id="tax-settings" className="scroll-mt-16">
            <TaxSettingsForm key={settingsYear} year={settingsYear} settings={rulesFor(settingsYear)} />
          </div>
        </details>
      </div>

      <details className="crm-panel space-y-3 p-4">
        <summary className="crm-panel-heading cursor-pointer">Импорт и источники проверки</summary>
        <p className="text-sm text-muted">Календарь от {dateLabel(importMetadata.asOf)}. Повторный импорт сохраняет сверки, суммы и документы.</p>
        <p className="text-sm text-muted">По проверенным открытым обязательствам CRM напоминает за 14, 7, 3 и 1 день. Сроки 2028 года и применимость условных событий проверяются по данным компании.</p>
        <ul className="space-y-1 text-sm">{taxSources.map(source => <li key={source.url}><a href={source.url} className={link} target="_blank" rel="noopener noreferrer">{source.label}</a></li>)}</ul>
        <ReimportTaxForm />
      </details>
    </div>
  );
}
