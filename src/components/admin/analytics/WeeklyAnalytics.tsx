import Link from "next/link";
import { HorizontalChartBar } from "@/components/admin/ChartBar";
import { ArrowUpRight, ChevronLeft, ChevronRight } from "lucide-react";
import { buttonClass } from "@/components/ui/Button";
import { formatDuration, formatMoney, formatPercent } from "@/lib/analytics/filters";
import { analyticsWeek, isWeeklyDetail, weeklyDetails, type WeeklyDetail } from "@/lib/analytics/week";
import { weeklyPlan, weeklyReport, weeklyRows, WEEKLY_PAGE_SIZE } from "@/lib/analytics/weekly-repository";
import { channelLabel, isRequestChannel } from "@/lib/requests/funnel";
import { formatRub } from "@/lib/sales-plan/calc";
import { margin } from "@/lib/sales-plan/finance";

const shortDate = (day: string) => day.split("-").slice(1).reverse().join(".");
const rangeLabel = (range: { from: string; to: string }) => `${shortDate(range.from)}–${shortDate(range.to)}.${range.to.slice(0, 4)}`;
const money = (value: number) => formatRub(value, true);
const number = (value: number) => value.toLocaleString("ru-RU", { maximumFractionDigits: 1 });
const percent = (value: number | null) => value === null ? "—" : `${number(value * 100)} %`;
const difference = (current: number, previous: number, render = number) => {
  const delta = current - previous;
  return `${delta > 0 ? "+" : delta < 0 ? "−" : ""}${render(Math.abs(delta))} к пред. неделе`;
};
const control = buttonClass("outline", "min-h-9 px-3 py-1.5 text-sm bg-white");

export async function WeeklyAnalytics({ params }: { params: Record<string, string | string[] | undefined> }) {
  const week = analyticsWeek(params.week);
  const detail = isWeeklyDetail(params.detail) ? params.detail : null;
  const page = typeof params.page === "string" && /^[1-9]\d{0,4}$/.test(params.page) ? Number(params.page) : 1;
  const href = (from: string, selected?: WeeklyDetail, p = 1) => {
    const query = new URLSearchParams({ week: from });
    if (selected) query.set("detail", selected);
    if (p > 1) query.set("page", String(p));
    return `/admin/analitika?${query}`;
  };
  const [data, prev, plan, previousPlan, rows] = await Promise.all([
    weeklyReport(week.range), weeklyReport(week.previous),
    weeklyPlan(week.range.to), weeklyPlan(week.previous.to),
    detail ? weeklyRows(week.range, detail, (page - 1) * WEEKLY_PAGE_SIZE) : [],
  ]);
  const currentMargin = margin(data.revenue, data.expenses);
  const previousMargin = margin(prev.revenue, prev.expenses);
  const contractAmounts = (values: typeof data.contracts) =>
    values.length ? values.map(({ amount, currency }) => formatMoney(amount, currency)).join(" · ") : money(0);
  const cards = [
    { id: "contacts", value: number(data.contacts), delta: difference(data.contacts, prev.contacts), note: "Уникальные клиенты по доступным контактам и связям в CRM" },
    { id: "qualified", value: number(data.qualified), delta: difference(data.qualified, prev.qualified), note: "Есть отметка о квалификации, профильная услуга или работа по сделке" },
    {
      id: "reply", value: formatDuration(data.median),
      delta: data.median !== null && prev.median !== null ? difference(data.median, prev.median, formatDuration) : `Пред. неделя · ${formatDuration(prev.median)}`,
      note: `Ждут ответа сейчас · ${data.waiting} (${difference(data.waiting, prev.waiting)}). Медиана по ответам сотрудников в чатах`,
    },
    { id: "contracts", value: number(data.contractCount), delta: difference(data.contractCount, prev.contractCount), note: `Сумма ${contractAmounts(data.contracts)} · ранее ${contractAmounts(prev.contracts)}` },
    {
      id: "conversion", value: formatPercent(data.conversion),
      delta: data.conversion.value !== null && prev.conversion.value !== null ? difference(data.conversion.value * 100, prev.conversion.value * 100, (v) => `${number(v)} п.п.`) : `Пред. неделя · ${formatPercent(prev.conversion)}`,
      note: `${data.conversion.numerator} из ${data.conversion.denominator} целевых клиентов недели дошли до договора`,
    },
    {
      id: "payments", value: money(data.revenue), delta: difference(data.revenue, prev.revenue, money),
      note: `План месяца к ${shortDate(week.range.to)} · ${percent(plan.progress)}. Ранее ${percent(previousPlan.progress)}`,
    },
    {
      id: "expenses", value: money(data.expenses), delta: difference(data.expenses, prev.expenses, money),
      note: `Маржа ${money(currentMargin.amount ?? 0)} · ${currentMargin.percent === null ? "—" : percent(currentMargin.percent / 100)}. Ранее ${money(previousMargin.amount ?? 0)}`,
    },
  ] satisfies { id: WeeklyDetail; value: string; delta: string; note: string }[];

  return (
    <div className="space-y-4">
      <div className="crm-panel flex flex-wrap items-center justify-between gap-x-4 gap-y-2 p-3 sm:p-4">
        <div>
          <h2 className="font-semibold text-ink">{rangeLabel({ from: week.range.from, to: week.sunday })}</h2>
          <p className="text-xs text-muted">{week.range.to < week.sunday ? `Данные по ${shortDate(week.range.to)} · ` : ""}Сравнение с {rangeLabel(week.previous)} · МСК</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Link aria-label="Предыдущая неделя" className={control} href={href(week.previous.from, detail ?? undefined)}><ChevronLeft size={16} aria-hidden="true" /></Link>
          <form action="/admin/analitika" method="get" className="flex items-center gap-1.5">
            <label className="sr-only" htmlFor="analytics-week-date">Дата в нужной неделе</label>
            <input id="analytics-week-date" name="week" type="date" min="2000-01-01" max={week.today} defaultValue={week.range.from} key={week.range.from} className="min-h-9 min-w-0 rounded-md border border-line-strong px-2 text-sm text-ink" />
            {detail ? <input type="hidden" name="detail" value={detail} /> : null}
            <button type="submit" className={control}>Показать</button>
          </form>
          {week.next ? <Link className={control} href={href(week.next, detail ?? undefined)} aria-label="Следующая неделя"><ChevronRight size={16} aria-hidden="true" /></Link> : null}
          {week.next ? <Link href={href(week.current, detail ?? undefined)} className="px-2 py-1 text-sm font-medium text-bronze-deep underline underline-offset-2">Текущая</Link> : null}
        </div>
      </div>

      {detail ? (
        <section className="crm-panel min-w-0 p-3 sm:p-4" aria-labelledby="weekly-detail">
          <Link href={href(week.range.from)} className="text-sm font-medium text-bronze-deep underline underline-offset-2">К показателям недели</Link>
          <h2 id="weekly-detail" className="mt-2 text-lg font-semibold text-ink">{weeklyDetails[detail]}</h2>
          {detail === "payments" ? (
            <p className="mt-1 text-sm text-muted">План месяца {plan.plan === null ? "—" : money(plan.plan)} · выполнено {percent(plan.progress)} к {shortDate(week.range.to)} · ранее {percent(previousPlan.progress)}. Выполнение считается по оплатам в рублях, привязанным к направлению.</p>
          ) : null}
          {detail === "expenses" ? (
            <p className="mt-1 text-sm text-muted">Маржа {money(currentMargin.amount ?? 0)} · {difference(currentMargin.amount ?? 0, previousMargin.amount ?? 0, money)}.</p>
          ) : null}
          {(detail === "payments" || detail === "contracts") ? (
            <p className="mt-1 text-sm text-muted">По валютам · {contractAmounts(detail === "payments" ? data.payments : data.contracts)}.</p>
          ) : null}
          {rows.length ? (
            <ul className="mt-3 divide-y divide-line border-t border-line">
              {rows.slice(0, WEEKLY_PAGE_SIZE).map((row) => {
                const record = row.chat ? `/admin/obrashcheniya/${row.id}` : `/admin/zayavki/${row.id}`;
                return (
                  <li key={`${row.id}:${row.day}:${row.currency}`} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 text-sm">
                    <div className="min-w-0">
                      {detail === "expenses" ? <p className="break-words font-medium text-ink">{row.title}</p> : <Link href={record} className="break-words font-medium text-bronze-deep underline underline-offset-2">{row.title}</Link>}
                      <p className="text-xs text-muted">{row.day}{isRequestChannel(row.channel) ? ` · ${channelLabel(row.channel)}` : ""}{row.note ? ` · ${row.note}` : ""}</p>
                    </div>
                    {row.currency && row.amount !== null ? <span className="text-ink tabular-nums">{formatMoney(Number(row.amount), row.currency)}</span> : null}
                    {detail === "reply" && row.seconds !== null ? <span className="text-muted">{formatDuration(Number(row.seconds))}</span> : null}
                    {detail === "conversion" ? <span className="text-muted">{row.converted ? "Договор заключён" : "Договора пока нет"}</span> : null}
                  </li>
                );
              })}
            </ul>
          ) : <p className="mt-3 text-sm text-muted">За выбранный период записей нет.</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {page > 1 ? <Link className={control} href={href(week.range.from, detail, page - 1)}>Назад</Link> : null}
            {rows.length > WEEKLY_PAGE_SIZE ? <Link className={control} href={href(week.range.from, detail, page + 1)}>Дальше</Link> : null}
            {detail === "expenses" || detail === "payments" ? (
              <Link className={control} href={`/admin/plan-prodazh?period=${plan.period}${detail === "expenses" ? "&view=expenses" : ""}`}>Открыть финансы</Link>
            ) : null}
          </div>
        </section>
      ) : (
        <>
          <ul className="grid grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-4">
            {cards.map(({ id, value, delta, note }) => (
              <li key={id} className="min-w-0">
                <Link href={href(week.range.from, id)} className="crm-panel block h-full min-w-0 px-3 py-2.5 hover:border-dark sm:p-4">
                  <span className="flex items-start justify-between gap-1 text-xs font-medium text-muted sm:text-sm">{weeklyDetails[id]} <ArrowUpRight size={14} className="shrink-0" aria-hidden="true" /></span>
                  <span data-testid={`weekly-${id}`} className="mt-1 block break-words text-lg font-semibold text-ink tabular-nums sm:text-2xl">{value}</span>
                  <span className="mt-1 block text-xs font-medium text-ink">{delta}</span>
                  <span className="mt-1 block text-xs text-muted">{note}</span>
                  {(id === "conversion" || id === "payments") && <div className="mt-2">
                    <HorizontalChartBar animateKey={week.range.from}
                      percent={(id === "conversion" ? data.conversion.value ?? 0 : plan.progress ?? 0) * 100} className="bg-dark" />
                  </div>}
                </Link>
              </li>
            ))}
          </ul>
          <div className="grid gap-2.5 md:grid-cols-3">
            {[
              { label: "Каналы новых обращений", rows: data.channels.map(({ channel, total }) => ({ label: isRequestChannel(channel) ? channelLabel(channel) : channel, count: total })) },
              { label: "Услуги в заявках", rows: data.services },
              { label: "Причины отказов", rows: data.loss },
            ].map((group) => (
              <details key={group.label} className="crm-panel min-w-0 self-start p-3">
                <summary className="cursor-pointer text-sm font-medium text-ink">{group.label}</summary>
                {group.rows.length ? (
                  <ul className="mt-2 divide-y divide-line">
                    {group.rows.map((row) => <li key={row.label} className="flex justify-between gap-2 py-1.5 text-sm text-muted"><span className="break-words">{row.label}</span><span className="font-medium tabular-nums text-ink">{row.count}</span></li>)}
                  </ul>
                ) : <p className="mt-2 text-sm text-muted">Нет записей за неделю.</p>}
              </details>
            ))}
          </div>
          <details className="text-xs text-muted">
            <summary className="cursor-pointer font-medium text-ink">Как считаются показатели</summary>
            <p className="mt-2">Клиенты объединяются по связям в CRM или номеру телефона, когда он известен. Канал берётся по первому обращению клиента за неделю. Квалификация и конверсия уточняются по мере обработки обращений. Время ответа считается календарное, от первого сообщения до первого доставленного ответа сотрудника.</p>
            <p className="mt-1">Договоры учитываются по дате договора. Поступления считаются по датам отдельных платежей, а если журнала нет — по оплате из заявки. Расходы берутся из журнала расходов. Маржа рассчитывается в рублях по записанным поступлениям и расходам. Для выполнения плана месяца учитываются поступления с назначенным направлением. Ручные итоги месяца остаются в «Финансах».</p>
          </details>
        </>
      )}
    </div>
  );
}
