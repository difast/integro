import type { Metadata } from "next";
import Link from "next/link";
import { Marked } from "marked";
import { requireOwnerPage } from "@/lib/admin/auth";
import { getSalesDocument } from "@/lib/sales-workflow/document";
import { getSalesCalendar, salesPath } from "@/lib/sales-workflow/repository";
import { listOverdueSales, listSalesDesk, salesKpi } from "@/lib/sales-workflow/overview";
import { salesFromLegacy, salesStages } from "@/lib/sales-workflow/rules";
import type { SalesCalendar } from "@/lib/sales-workflow/calendar";
import { channelLabel, CURRENCIES } from "@/lib/requests/funnel";
import { formatMoscowDateTime } from "@/lib/requests/csv";
import { currentPeriod, isPeriod } from "@/lib/sales-plan/period";
import { buttonClass } from "@/components/ui/Button";
import { CopySalesText, SalesForm } from "@/components/admin/sales-workflow/Controls";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { Field, SalesPanel, salesControl } from "@/components/admin/sales-workflow/Fields";
import { calendarAction, reconciliationAction, salesRevenueAction } from "./actions";

export const metadata: Metadata = { title: "Отдел продаж" };
const tabs = { deals: "Сделки", regulation: "Регламент", scripts: "Скрипты", templates: "Шаблоны КП", kpi: "KPI", sla: "Календарь и SLA" } as const;
type Tab = keyof typeof tabs;
const headings = ["Выручка по учёту", "Поступившие оплаты", "Сумма договоров"];
const fmt = (value: string | null, currency: string) => value === null ? "Нет данных" : new Intl.NumberFormat("ru-RU", { style: "currency", currency }).format(Number(value));

function Calendar({ calendar, owner }: { calendar: SalesCalendar | null; owner: boolean }) {
  const defaults = calendar ?? { days: [0,1,2,3,4,5,6], open: "10:00", close: "20:00", closed: [], phone: 5, site: 5, messages: 10,
    standardQuote: 120, complexQuoteDays: 1, handoff: 30, followDays: [3,7,14], maturityDays: null };
  const labels = {
    phone: "Перезвон по пропущенному, рабочих минут", site: "Заявка сайта, рабочих минут", messages: "Другие входящие каналы, рабочих минут",
    standardQuote: "Стандартное КП, рабочих минут", complexQuoteDays: "Сложное КП, рабочих дней", handoff: "Передача, рабочих минут",
    maturityDays: "Срок созревания когорты KPI, дней",
  } as const;
  return (
    <SalesPanel title="Календарь и SLA">
      <p className="text-sm text-muted">{calendar
        ? "Календарь утверждён. Новые заявки получают сроки первого контакта. Просрочки видны в колокольчике CRM и списке задач."
        : "Календарь ещё не сохранён. После утверждения сроки будут создаваться для новых заявок. Старые записи можно взять в работу из списка."}</p>
      {owner ? <SalesForm action={calendarAction} label="Сохранить график и включить SLA">
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Рабочие дни по Москве</legend>
          <div className="flex flex-wrap gap-3 text-sm">
            {["Вс","Пн","Вт","Ср","Чт","Пт","Сб"].map((day, i) => (
              <label key={day} className="flex items-center gap-1"><input type="checkbox" name="days" value={i} defaultChecked={defaults.days.includes(i)} />{day}</label>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Начало рабочего дня"><input type="time" name="open" required defaultValue={defaults.open} className={salesControl} /></Field>
          <Field label="Конец рабочего дня"><input type="time" name="close" required defaultValue={defaults.close} className={salesControl} /></Field>
          {Object.entries(labels).map(([key,label]) => <Field key={key} label={label}><input type="number" name={key} min={1}
            required={key !== "maturityDays"} defaultValue={defaults[key as keyof typeof labels] ?? ""} className={salesControl} /></Field>)}
          <Field label="Дни повторных касаний после КП"><input name="followDays" defaultValue={defaults.followDays.join(", ")} className={salesControl} /></Field>
          <Field label="Нерабочие даты, ГГГГ-ММ-ДД"><input name="closed" defaultValue={defaults.closed.join(", ")} className={salesControl} /></Field>
        </div>
        <p className="text-sm text-muted">Первое касание после КП назначается на следующий рабочий день. Ответ на входящий звонок за 20 секунд проверяется при сверке канала.</p>
      </SalesForm> : calendar ? <ul className="space-y-1 text-sm">
        <li>Рабочее время {calendar.open}–{calendar.close} МСК</li>
        {Object.entries(labels).map(([key,label]) => <li key={key}>{label} · {calendar[key as keyof typeof labels] ?? "Не задано"}</li>)}
      </ul> : null}
    </SalesPanel>
  );
}

async function Kpi({ month, owner, calendar }: { month: string; owner: boolean; calendar: SalesCalendar | null }) {
  const data = await salesKpi(month, calendar?.maturityDays ?? null);
  const m = data.counts;
  const ratio = (n: number, denominator: number) => denominator ? `${Math.round(n / denominator * 1000) / 10}% (${n} из ${denominator})` : "Нет данных";
  const cards = [
    ["Обработанные обращения", ratio(m.contacted,m.total), "С зафиксированной попыткой контакта / все обращения когорты. Ориентир 100%."],
    ["Регистрация обращений", data.reconciliation ? ratio(data.reconciliation.registered,data.reconciliation.found) : "Нужна сверка каналов", "Зарегистрированные / выявленные по сверке. Ориентир 100%."],
    ["Соблюдение SLA", ratio(m.met,m.due), "Выполнены в срок / все задачи со сроком в месяце. Ориентир ≥95%."],
    ["Конверсия квалифицированных", calendar?.maturityDays ? ratio(m.matured_won,m.matured) : "Задайте срок созревания", "Выиграны / квалифицированные сделки одной созревшей когорты. Ориентир 25–35%."],
    ["Средний чек выигранных", data.totals.filter(t => t.avg_won !== null).map(t => fmt(t.avg_won,t.currency)).join(" · ") || "Нет данных", "Сумма выигранных сделок с суммой / количество таких сделок. Ориентир 160 000 ₽."],
    ["Потери по вине менеджера", ratio(m.losses,m.total), "Подтверждённые руководителем потери / все обращения когорты. Ориентир 0%."],
    ["Открытые без следующего действия", ratio(m.no_next,m.open), "Без активной задачи / открытые сделки на сегодня с допустимыми касаниями. Ориентир 0%."],
  ];
  return (
    <>
      <SalesPanel title="Показатели отдела продаж">
        <form action={salesPath} method="get" className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="view" value="kpi" />
          <Field label="Месяц"><input type="month" name="month" defaultValue={month} className={salesControl} /></Field>
          <button className={buttonClass("outline", "min-h-10 px-4")}>Показать</button>
        </form>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {cards.map(([label, result, description]) => (
            <div key={label} className="rounded-[var(--radius-card)] bg-mist p-4">
              <h3 className="text-sm font-medium">{label}</h3><p className="mt-1 text-lg font-semibold">{result}</p>
              <p className="mt-1 text-xs text-muted">{description}</p>
            </div>
          ))}
        </div>
      </SalesPanel>
      <SalesPanel title="Договоры, платежи и признанная выручка">
        {data.totals.length ? <div className="overflow-x-auto"><table className="w-full text-left text-sm">
          <thead><tr><th className="pr-4">Валюта</th>{headings.map(heading => <th key={heading} className="pr-4">{heading}</th>)}</tr></thead>
          <tbody>{data.totals.map(t => <tr key={t.currency} className="border-t border-line">
            <td className="py-2 pr-4">{t.currency}</td><td className="pr-4">{fmt(t.revenue,t.currency)}</td>
            <td className="pr-4">{fmt(t.payments,t.currency)}</td><td>{fmt(t.contracts,t.currency)}</td>
          </tr>)}</tbody>
        </table></div> : <p className="text-sm text-muted">За месяц пока нет финансовых данных.</p>}
        <p className="text-sm text-muted">Договоры и накопленная оплата берутся из карточек заявок. При нескольких платежах текущая модель относится к дате последнего поступления. Признанная выручка вносится отдельно по данным учёта.</p>
        {data.revenueRows.length ? <ul className="divide-y divide-line text-sm">{data.revenueRows.map(row => <li className="py-2" key={row.reference}>{row.day} · {row.reference} · {fmt(row.amount,row.currency)}</li>)}</ul> : null}
        {owner ? <SalesForm action={salesRevenueAction} label="Сохранить выручку">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Идентификатор операции"><input className={salesControl} name="reference" maxLength={120} required /></Field>
            <Field label="Дата признания"><input className={salesControl} name="recognizedOn" type="date" required /></Field>
            <Field label="Сумма"><input className={salesControl} name="amount" inputMode="decimal" required /></Field>
            <Field label="Валюта"><select className={salesControl} name="currency">{CURRENCIES.map(c => <option key={c}>{c}</option>)}</select></Field>
          </div>
        </SalesForm> : null}
      </SalesPanel>
      <SalesPanel title="Воронка, источники и причины отказа">
        <div className="grid gap-4 sm:grid-cols-3">
          <div><h3 className="font-medium">Этапы когорты</h3>{data.stages.map(s => <p className="text-sm" key={s.stage + s.legacy}>{s.stage ? salesStages[s.stage as keyof typeof salesStages] : salesStages[salesFromLegacy[s.legacy as keyof typeof salesFromLegacy]]} · {s.count}</p>)}</div>
          <div><h3 className="font-medium">Каналы</h3>{data.channels.map(ch => <p className="text-sm" key={ch.channel}>{channelLabel(ch.channel)} · {ch.count}</p>)}</div>
          <div><h3 className="font-medium">Отказы за месяц</h3>{data.reasons.map(reason => <p className="text-sm" key={reason.title}>{reason.title} · {reason.count}</p>)}</div>
        </div>
        {owner ? <SalesForm action={reconciliationAction} label="Сохранить сверку">
          <input type="hidden" name="month" value={month} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Выявлено по каналам"><input type="number" min={0} name="found" className={salesControl} defaultValue={data.reconciliation?.found} required /></Field>
            <Field label="Зарегистрировано в CRM"><input type="number" min={0} name="registered" className={salesControl} defaultValue={data.reconciliation?.registered} required /></Field>
          </div>
        </SalesForm> : null}
      </SalesPanel>
    </>
  );
}

async function DealDesk({ q, page }: { q: string; page: number }) {
  const [rows, overdue] = await Promise.all([listSalesDesk(q, page), listOverdueSales()]);
  const browse = (current: number) => `${salesPath}?q=${encodeURIComponent(q)}&page=${current}`;
  return (
    <>
      <SalesPanel title="Заявки и сделки">
        <form className="flex flex-wrap items-end gap-2" action={salesPath} method="get">
          <Field label="Поиск по клиенту, телефону или почте"><input name="q" defaultValue={q} maxLength={150} className={salesControl} /></Field>
          <button className={buttonClass("outline", "min-h-10 px-4")}>Найти</button>
          <Link href="/admin/zayavki/novaya" className={buttonClass("primary", "min-h-10 px-4")}>Новая заявка</Link>
        </form>
        {rows.length ? <ul className="divide-y divide-line border-y border-line">{rows.map(row => (
          <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <Link href={salesPath + "/" + row.id} className="text-link font-medium wrap-anywhere">{row.name}</Link>
              <p className="text-xs text-muted">{channelLabel(row.channel)} · {row.service_title}</p>
              {(row.phone || row.email) && <p className="text-sm text-muted wrap-anywhere">{[row.phone, row.email].filter(Boolean).join(" · ")}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
              <StatusBadge status={row.status} />
              {row.relation === "duplicate" ? "Дубль" : row.legacy !== "no_answer" ? salesStages[row.stage ?? salesFromLegacy[row.legacy]] : null}
              {row.assignee ? `· ${row.assignee}` : ""}
              {row.next_at ? `· ${formatMoscowDateTime(row.next_at)}` : ""}
              {!row.managed ? "· Заявка без карточки продаж" : ""}
            </div>
          </li>
        ))}</ul> : <p className="text-sm text-muted">Заявок по этому запросу нет.</p>}
        <div className="flex gap-4 text-sm">
          {page > 1 ? <Link className="text-link" href={browse(page - 1)}>Назад</Link> : null}
          {(rows[0]?.total ?? 0) > page * 30 ? <Link className="text-link" href={browse(page + 1)}>Далее</Link> : null}
        </div>
      </SalesPanel>
      {overdue.length ? <SalesPanel title="Просроченные задачи">
        <ul className="divide-y divide-line text-sm">{overdue.map(item => (
          <li key={item.id + item.key} className="py-2">
            <Link href={salesPath + "/" + item.id} className="text-link">{item.name}</Link> · {item.label} · {formatMoscowDateTime(item.due_at)}
          </li>
        ))}</ul>
      </SalesPanel> : null}
    </>
  );
}

export default async function SalesPage({ searchParams }: {
  searchParams: Promise<{ view?: string; q?: string; page?: string; month?: string }>;
}) {
  const actor = await requireOwnerPage();
  const params = await searchParams;
  const view: Tab = params.view && Object.hasOwn(tabs, params.view) ? params.view as Tab : "deals";
  const documents = view === "regulation" || view === "scripts" || view === "templates" ? await getSalesDocument() : null;
  const calendar = view === "sla" || view === "kpi" ? await getSalesCalendar() : null;
  return (
    <div className="container-page space-y-4 py-8">
      <h1 className="crm-page-title">Отдел продаж</h1>
      <nav aria-label="Отдел продаж" className="flex flex-wrap gap-2">
        {Object.entries(tabs).map(([key, label]) => (
          <Link key={key} href={key === "deals" ? salesPath : salesPath + "?view=" + key} aria-current={view === key ? "page" : undefined}
            className={buttonClass(view === key ? "primary" : "outline", "min-h-9 px-3")}>{label}</Link>
        ))}
      </nav>
      {view === "deals" ? <DealDesk q={typeof params.q === "string" ? params.q.trim().slice(0,150) : ""}
        page={typeof params.page === "string" && /^\d{1,5}$/.test(params.page) ? Math.max(1,Number(params.page)) : 1} /> : null}
      {view === "sla" ? <Calendar calendar={calendar} owner={actor === "primary"} /> : null}
      {view === "kpi" ? <Kpi month={isPeriod(params.month) ? params.month : currentPeriod()} owner={actor === "primary"} calendar={calendar} /> : null}
      {view === "regulation" && documents ? <div className="crm-panel p-4 sm:p-6">
        <article className="article-body" dangerouslySetInnerHTML={{__html: new Marked({renderer: { html: () => "" }}).parse(documents.regulation, {async:false})}} />
      </div> : null}
      {view === "scripts" && documents ? <SalesPanel title="Скрипты продаж">
        {documents.scripts.map(script => <details key={script.title} className="rounded-[var(--radius-card)] border border-line p-4">
          <summary className="cursor-pointer font-medium">{script.title}</summary>
          <p className="my-3 whitespace-pre-wrap text-sm leading-relaxed">{script.text}</p>
          <CopySalesText text={script.text} />
        </details>)}
      </SalesPanel> : null}
      {view === "templates" && documents ? <SalesPanel title="Шаблоны коммерческих предложений">
        <p className="text-sm text-muted">Чтобы заполнить и сохранить версию КП, откройте сделку.</p>
        {documents.templates.map(template => <details key={template.id} className="rounded-[var(--radius-card)] border border-line p-4">
          <summary className="cursor-pointer font-medium">{template.title}</summary>
          <pre className="my-3 whitespace-pre-wrap wrap-anywhere font-sans text-sm">{template.text}</pre>
          <CopySalesText text={template.text} />
        </details>)}
        <details className="rounded-[var(--radius-card)] border border-line p-4"><summary className="cursor-pointer font-medium">Сопроводительное сообщение</summary>
          <p className="my-3 text-sm">{documents.cover}</p><CopySalesText text={documents.cover} /></details>
      </SalesPanel> : null}
    </div>
  );
}
