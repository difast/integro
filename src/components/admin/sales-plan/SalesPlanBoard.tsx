"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Loader2, RotateCcw, Save } from "lucide-react";
import { resetPlanAction, saveOverallRevenuePlan, savePlanAction, type PlanSnapshot } from "@/app/admin/plan-prodazh/actions";
import {
  computeMetrics,
  computeTotals,
  emptyPlanInput,
  formatCount,
  formatDeviation,
  formatPercent,
  formatRub,
  parsers,
  revenueWithMonthlyPlan,
  toInputValue,
  type AutoFacts,
  type DirectionMetrics,
  type FactMetric,
  type NumberField,
  type PlanInput,
} from "@/lib/sales-plan/calc";
import { AutoSaveForm } from "@/components/admin/AutoSaveForm";
import type { MonthlyRevenuePlan } from "@/lib/sales-plan/repository";
import { HorizontalChartBar } from "@/components/admin/ChartBar";
import { periodLabel } from "@/lib/sales-plan/period";

export type BoardDirection = { id: string; title: string };
export type BoardAuto = AutoFacts & { leadsByChannel: Record<string, number>; paidWithoutDate: number; paidNonRub: number };

type Base = { input: PlanInput; version: number | null; updatedAt: string | null };
type Errors = Record<string, Partial<Record<NumberField, string>>>;
type Status =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; at: string }
  | { kind: "error"; message: string }
  | { kind: "invalid" }
  | { kind: "conflict"; conflicts: Record<string, PlanSnapshot | null> };

type MetricKey = FactMetric | "averageCheck" | "conversion";

const metricInfo = {
  revenue: { label: "Выручка, ₽", kind: "rub" },
  sales: { label: "Продажи, шт.", kind: "count" },
  leads: { label: "Лиды, шт.", kind: "count" },
  averageCheck: { label: "Средний чек", kind: "rub" },
  conversion: { label: "Конверсия", kind: "pp" },
} as const;

const editableMetrics = ["revenue", "sales", "leads"] as const;

const autoRules: Record<FactMetric, string> = {
  revenue:
    "Поступления в рублях за выбранный месяц по заявкам этого направления. Платежи берутся из журнала сделки или из заявки, если журнала нет.",
  sales: "Число таких оплаченных заявок: одна заявка — один заказ за месяц. Заявки и сообщения без оплаты продажами не считаются.",
  leads:
    "Уникальные клиенты, оставившие заявку по направлению в выбранном месяце (по дате создания): карточка мессенджера с учётом связанных, иначе телефон, иначе сама заявка. Несколько сообщений одного клиента — один лид.",
};

const inputFields: Record<"revenue" | "sales" | "leads", { plan: NumberField; fact: NumberField; mode: "decimal" | "numeric" }> = {
  revenue: { plan: "revenuePlan", fact: "revenueFact", mode: "decimal" },
  sales: { plan: "salesPlan", fact: "salesFact", mode: "numeric" },
  leads: { plan: "leadsPlan", fact: "leadsFact", mode: "numeric" },
};

function formatValue(key: MetricKey, value: number | null): string {
  if (key === "revenue" || key === "averageCheck") return formatRub(value, true);
  if (key === "conversion") return formatPercent(value);
  return formatCount(value);
}

const toneClass = (value: number | null) => (value === null || value === 0 ? "text-muted" : value > 0 ? "text-success" : "text-danger");
const same = (a: PlanInput, b: PlanInput) => JSON.stringify(a) === JSON.stringify(b);

function validate(input: PlanInput): Partial<Record<NumberField, string>> {
  const errors: Partial<Record<NumberField, string>> = {};
  for (const field of Object.keys(parsers) as NumberField[]) {
    const parsed = parsers[field](input[field]);
    if (!parsed.ok) errors[field] = parsed.error;
  }
  return errors;
}

function NumberInput({
  value,
  onChange,
  label,
  error,
  mode,
  hint,
}: {
  value: string | null;
  onChange: (v: string) => void;
  label: string;
  error?: string;
  mode: "decimal" | "numeric";
  hint: string;
}) {
  return (
    <span className="block">
      <input
        type="text"
        inputMode={mode}
        autoComplete="off"
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
        aria-invalid={error ? true : undefined}
        title={error ?? hint}
        placeholder="—"
        className={`block w-full min-w-0 rounded-[8px] border bg-white px-2 py-1.5 text-right text-[0.875rem] text-ink tabular-nums focus:border-dark focus:outline-none ${
          error ? "border-danger" : "border-line-strong"
        }`}
      />
      {error ? <span className="mt-0.5 block text-right text-[0.6875rem] text-danger">{error}</span> : null}
    </span>
  );
}

function AutoValue({ value, rule }: { value: string; rule: string }) {
  return (
    <span className="inline-flex flex-wrap items-baseline gap-1 break-words tabular-nums">
      {value}
      <span className="rounded bg-mist px-1 text-[0.625rem] font-medium tracking-wide text-muted uppercase" title={rule}>
        авто
      </span>
    </span>
  );
}

export function SalesPlanBoard({
  period,
  directions,
  records,
  monthlyPlan,
  auto,
  unclassified,
  previous,
  channelLabels,
}: {
  period: string;
  directions: BoardDirection[];
  records: Record<string, PlanSnapshot>;
  monthlyPlan: MonthlyRevenuePlan | null;
  auto: Record<string, BoardAuto>;
  unclassified: { leads: number; paid: number };
  previous: { period: string; metrics: Record<string, DirectionMetrics> };
  channelLabels: Record<string, string>;
}) {
  const router = useRouter();
  const [base, setBase] = useState<Record<string, Base>>(() =>
    Object.fromEntries(
      directions.map((d) => {
        const r = records[d.id];
        return [d.id, r ? { input: r.input, version: r.version, updatedAt: r.updatedAt } : { input: emptyPlanInput(), version: null, updatedAt: null }];
      }),
    ),
  );
  const [draft, setDraft] = useState<Record<string, PlanInput>>(() => Object.fromEntries(directions.map((d) => [d.id, base[d.id]!.input])));
  const [view, setView] = useState("overview");
  const [mobileMetric, setMobileMetric] = useState<FactMetric>("revenue");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [serverErrors, setServerErrors] = useState<Errors>({});
  const [pending, startTransition] = useTransition();

  const dirtyIds = directions.filter((d) => !same(draft[d.id]!, base[d.id]!.input)).map((d) => d.id);
  const dirty = dirtyIds.length > 0;
  const errors: Errors = useMemo(() => {
    const result: Errors = {};
    for (const d of directions) {
      const e = { ...validate(draft[d.id]!), ...(serverErrors[d.id] ?? {}) };
      if (Object.keys(e).length) result[d.id] = e;
    }
    return result;
  }, [draft, directions, serverErrors]);
  const hasErrors = Object.keys(errors).length > 0;

  const metrics = useMemo(
    () => Object.fromEntries(directions.map((d) => [d.id, computeMetrics(draft[d.id]!, auto[d.id] ?? null)])) as Record<string, DirectionMetrics>,
    [draft, auto, directions],
  );
  const totals = useMemo(() => computeTotals(directions.map((d) => metrics[d.id]!)), [metrics, directions]);

  const revenue = revenueWithMonthlyPlan(totals.revenue, monthlyPlan?.amount ?? null);

  const dirtyRef = useRef(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
    const handler = (event: BeforeUnloadEvent) => {
      if (dirtyRef.current) event.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  const setField = (id: string, field: keyof PlanInput, value: string) => {
    setDraft((prev) => ({ ...prev, [id]: { ...prev[id]!, [field]: value.trim() === "" ? null : value } }));
    setServerErrors((prev) => {
      if (!prev[id]?.[field as NumberField]) return prev;
      const next = { ...prev, [id]: { ...prev[id] } };
      delete next[id]![field as NumberField];
      return next;
    });
    if (status.kind === "saved" || status.kind === "invalid") setStatus({ kind: "idle" });
  };
  const setSource = (id: string, metric: FactMetric, source: "auto" | "manual") =>
    setDraft((prev) => ({ ...prev, [id]: { ...prev[id]!, [`${metric}Source`]: source } }));

  function save(versionOverride?: Record<string, number | null>) {
    if (!dirty || hasErrors) {
      if (hasErrors) setStatus({ kind: "invalid" });
      return;
    }
    const rows = dirtyIds.map((id) => ({ directionId: id, version: versionOverride && id in versionOverride ? versionOverride[id]! : base[id]!.version, input: draft[id]! }));
    setStatus({ kind: "saving" });
    startTransition(async () => {
      try {
        const result = await savePlanAction({ period, rows });
        if (result.status === "saved") {
          setBase((prev) => {
            const next = { ...prev };
            for (const [id, r] of Object.entries(result.saved)) next[id] = { input: r.input, version: r.version, updatedAt: r.updatedAt };
            return next;
          });
          setDraft((prev) => {
            const next = { ...prev };
            for (const [id, r] of Object.entries(result.saved)) next[id] = r.input;
            return next;
          });
          setServerErrors({});
          setStatus({ kind: "saved", at: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) });
          router.refresh();
        } else if (result.status === "invalid") {
          setServerErrors(result.errors);
          setStatus({ kind: "invalid" });
        } else if (result.status === "conflict") {
          setStatus({ kind: "conflict", conflicts: result.conflicts });
        } else {
          setStatus({ kind: "error", message: result.message });
        }
      } catch {
        setStatus({ kind: "error", message: "Нет связи с сервером. Значения остались на странице — проверьте соединение и повторите." });
      }
    });
  }

  function loadServerVersion(conflicts: Record<string, PlanSnapshot | null>) {
    const next = { ...base };
    const nextDraft = { ...draft };
    for (const [id, r] of Object.entries(conflicts)) {
      next[id] = r ? { input: r.input, version: r.version, updatedAt: r.updatedAt } : { input: emptyPlanInput(), version: null, updatedAt: null };
      nextDraft[id] = next[id]!.input;
    }
    setBase(next);
    setDraft(nextDraft);
    setStatus({ kind: "idle" });
  }

  function overwrite(conflicts: Record<string, PlanSnapshot | null>) {
    const versions: Record<string, number | null> = {};
    for (const [id, r] of Object.entries(conflicts)) versions[id] = r ? r.version : null;
    setBase((prev) => {
      const next = { ...prev };
      for (const [id, v] of Object.entries(versions)) next[id] = { ...next[id]!, version: v };
      return next;
    });
    save(versions);
  }

  function reset(id: string) {
    const title = directions.find((d) => d.id === id)?.title ?? "";
    if (!window.confirm(`Очистить все значения направления «${title}» за ${periodLabel(period).toLowerCase()}? Плановые и ручные фактические значения будут удалены.`)) return;
    const current = base[id]!;
    if (current.version === null) {
      setDraft((prev) => ({ ...prev, [id]: emptyPlanInput() }));
      return;
    }
    setStatus({ kind: "saving" });
    startTransition(async () => {
      try {
        const result = await resetPlanAction({ period, directionId: id, version: current.version! });
        if (result.status === "deleted") {
          setBase((prev) => ({ ...prev, [id]: { input: emptyPlanInput(), version: null, updatedAt: null } }));
          setDraft((prev) => ({ ...prev, [id]: emptyPlanInput() }));
          setStatus({ kind: "saved", at: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) });
          router.refresh();
        } else if (result.status === "conflict") {
          setStatus({ kind: "error", message: "Значения изменены в другом окне. Обновите страницу и повторите сброс." });
        } else {
          setStatus({ kind: "error", message: result.message });
        }
      } catch {
        setStatus({ kind: "error", message: "Нет связи с сервером. Повторите попытку." });
      }
    });
  }

  const direction = directions.find((entry) => entry.id === view);
  const selectedAuto = direction ? auto[direction.id] : undefined;
  const selected = direction ? metrics[direction.id] : undefined;
  const selectedDraft = direction ? draft[direction.id] : undefined;
  const comparison = selected && (
    <div className="min-w-0 divide-y divide-line px-3 text-xs text-muted">
      {(["averageCheck", "conversion"] as const).map((key) => (
        <dl key={key} aria-label={metricInfo[key].label} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
          <dt className="min-w-20 font-medium text-ink">{metricInfo[key].label}</dt>
          <dd>План {formatValue(key, selected[key].plan)}</dd>
          <dd>Факт {formatValue(key, selected[key].fact)}</dd>
          <dd className={toneClass(selected[key].deviation)}>{formatDeviation(selected[key].deviation, metricInfo[key].kind)}</dd>
        </dl>
      ))}
    </div>
  );

  return (
    <div className="space-y-2 sm:space-y-2.5">
      <div hidden={view !== "overview"}>
        <AutoSaveForm revision={String(monthlyPlan?.version ?? 0)} save={data => saveOverallRevenuePlan(period, data)}
          className="crm-panel grid gap-2 p-3 sm:grid-cols-[minmax(0,16rem)_1fr] sm:items-end" statusClassName="sm:col-start-2">
          <label className="block text-sm font-semibold text-ink">
            Общий план выручки, ₽
            <input name="monthlyRevenue" inputMode="decimal" autoComplete="off" maxLength={32}
              defaultValue={toInputValue(monthlyPlan?.amount ?? null)} placeholder="Например, 350 000"
              aria-describedby="monthly-revenue-help"
              className="mt-1 block min-h-10 w-full rounded-[var(--radius-control)] border border-line-strong bg-white px-2.5 text-sm font-normal tabular-nums text-ink focus:border-dark focus:outline-none" />
          </label>
          <p id="monthly-revenue-help" className="text-xs text-muted">
            Цель на {periodLabel(period).toLowerCase()}. Оставьте поле пустым, чтобы использовать сумму планов по направлениям.
          </p>
        </AutoSaveForm>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="finance-direction" className="text-sm font-medium text-ink">Направление</label>
        <select
          id="finance-direction"
          value={view}
          onChange={(event) => setView(event.target.value)}
          className="min-h-9 min-w-0 max-w-full rounded-[var(--radius-control)] border border-line-strong bg-white px-2.5 text-sm text-ink"
        >
          <option value="overview">Все направления</option>
          {directions.map(({ id, title }) => <option key={id} value={id}>{title}{dirtyIds.includes(id) ? " *" : ""}</option>)}
        </select>
      </div>

      {unclassified.leads + unclassified.paid > 0 ? (
        <p className="rounded-[var(--radius-control)] border-l-[3px] border-bronze bg-white px-3 py-2 text-xs text-ink">
          Без направления за месяц: заявок — {unclassified.leads}, оплат — {unclassified.paid}. Они не входят в автоматический факт.{" "}
          <Link href="/admin?direction=none" className="font-medium text-bronze-deep underline underline-offset-2">Классифицировать</Link>
        </p>
      ) : null}

      {direction && selected && selectedDraft ? (
        <fieldset disabled={pending} className="min-w-0">
          <section aria-label={`Направление «${direction.title}»`} className="space-y-2 sm:space-y-2.5">
            <div className="flex flex-wrap gap-1 sm:hidden" aria-label="Показатель">
              {editableMetrics.map((key) => (
                <button
                  key={key} type="button" aria-pressed={mobileMetric === key} onClick={() => setMobileMetric(key)}
                  className="rounded-md px-2 py-1.5 text-xs text-ink aria-pressed:bg-mist aria-pressed:font-semibold"
                >
                  {metricInfo[key].label.split(",")[0]}
                </button>
              ))}
            </div>

            <div className="grid gap-2.5 sm:grid-cols-3">
              {editableMetrics.map((key) => {
                const info = metricInfo[key];
                const fields = inputFields[key];
                const manual = selectedDraft[`${key}Source`] === "manual";
                const record = selected[key];
                const prev = previous.metrics[direction.id]?.[key].fact ?? null;
                return (
                  <div key={key} className={`crm-panel min-w-0 space-y-1.5 p-2.5 sm:space-y-2 sm:p-3 ${mobileMetric === key ? "" : "hidden sm:block"}`}>
                    <h2 className="text-sm font-semibold text-ink">{info.label}</h2>
                    <div className="grid grid-cols-2 gap-2 text-xs text-muted">
                      <div className="min-w-0">
                        <span className="mb-1 block">План</span>
                        <NumberInput value={selectedDraft[fields.plan]} onChange={(value) => setField(direction.id, fields.plan, value)}
                          label={`${direction.title}: ${info.label} — план`} error={errors[direction.id]?.[fields.plan]} mode={fields.mode} hint="Значение на выбранный месяц" />
                      </div>
                      <div className="min-w-0">
                        <span className="mb-1 block">Факт</span>
                        {manual ? (
                          <NumberInput value={selectedDraft[fields.fact]} onChange={(value) => setField(direction.id, fields.fact, value)}
                            label={`${direction.title}: ${info.label} — факт (вручную)`} error={errors[direction.id]?.[fields.fact]} mode={fields.mode} hint="Пустое поле означает, что факт не задан" />
                        ) : <AutoValue value={formatValue(key, record.fact)} rule={autoRules[key]} />}
                      </div>
                    </div>
                    <label className="block text-xs text-muted">
                      Источник факта
                      <select value={manual ? "manual" : "auto"} onChange={(event) => setSource(direction.id, key, event.target.value === "manual" ? "manual" : "auto")}
                        aria-label={`Источник факта: ${info.label}`}
                        className="mt-1 block w-full rounded-md border border-line-strong bg-white px-2 py-1.5 text-sm text-ink">
                        <option value="auto">Из CRM</option>
                        <option value="manual">Вручную</option>
                      </select>
                    </label>
                    <div aria-label={`Итоги: ${info.label}`} className="flex flex-wrap justify-between gap-x-2 text-xs">
                      <span className={toneClass(record.deviation)} title="Факт минус план">{formatDeviation(record.deviation, info.kind)}</span>
                      <span className="text-muted">Выполнение {formatPercent(record.completion)}</span>
                    </div>
                    <HorizontalChartBar percent={record.completion ?? 0} className="bg-dark" animateKey={direction.id} />
                    <details className="border-t border-line pt-1.5 text-xs text-muted">
                      <summary className="cursor-pointer text-ink">Источники и сравнение</summary>
                      <p className="mt-1">Из CRM {formatValue(key, selectedAuto?.[key] ?? null)}. {autoRules[key]}</p>
                      <p className="mt-1">{periodLabel(previous.period)} · {formatValue(key, prev)}</p>
                      {key === "leads" && Object.keys(selectedAuto?.leadsByChannel ?? {}).length ? (
                        <p className="mt-1">По каналам · {Object.entries(selectedAuto!.leadsByChannel).map(([channel, count]) => `${channelLabels[channel] ?? channel} — ${count}`).join(", ")}</p>
                      ) : null}
                      {key === "revenue" && selectedAuto && (selectedAuto.paidWithoutDate > 0 || selectedAuto.paidNonRub > 0) ? (
                        <p className="mt-1 text-danger">Не учтены оплаты без даты ({selectedAuto.paidWithoutDate}) и оплаты в другой валюте ({selectedAuto.paidNonRub}).</p>
                      ) : null}
                    </details>
                  </div>
                );
              })}
            </div>

            <div className="crm-panel hidden sm:block">{comparison}</div>
            <details className="crm-panel sm:hidden">
              <summary className="cursor-pointer px-3 py-1.5 text-xs text-muted">Средний чек и конверсия</summary>
              {comparison}
            </details>

            <div className="flex flex-wrap justify-between gap-1.5 text-xs text-muted">
              <span className="hidden sm:inline">{base[direction.id]?.updatedAt ? `Сохранено ${new Date(base[direction.id]!.updatedAt!).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" })}` : "План ещё не сохранялся"}</span>
              <button type="button" onClick={() => reset(direction.id)} disabled={pending} className="font-medium text-danger underline underline-offset-2">Очистить план направления</button>
            </div>
          </section>
        </fieldset>
      ) : (
        <>
          <dl aria-label="Итоги по всем направлениям" className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="plan-kpi">
            <Kpi title="Плановая выручка" value={formatRub(revenue.plan, true)} testId="kpi-revenue-plan" />
            <Kpi title="Фактическая выручка" value={formatRub(totals.revenue.fact, true)} testId="kpi-revenue-fact" />
            <Kpi title="Выполнение по выручке" value={formatPercent(revenue.completion)} testId="kpi-revenue-completion" />
            <Kpi title="Средний чек" value={formatRub(totals.averageCheck.fact)} testId="kpi-check" />
            <Kpi title="Продажи · план" value={formatCount(totals.sales.plan)} testId="kpi-sales-plan" />
            <Kpi title="Продажи · факт" value={formatCount(totals.sales.fact)} testId="kpi-sales-fact" />
            <Kpi title="Лиды · факт" value={formatCount(totals.leads.fact)} testId="kpi-leads-fact" />
            <Kpi title="Конверсия · факт" value={formatPercent(totals.conversion.fact)} testId="kpi-conversion" />
          </dl>
          <fieldset disabled={pending} className="crm-panel min-w-0 p-3">
            <legend className="sr-only">Ручной ввод плана выручки</legend>
            <h2 className="mb-1 text-sm font-semibold text-ink">План выручки по направлениям</h2>
            <p className="mb-2 text-xs text-muted">Для продаж, лидов и источника факта выберите направление выше.</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {directions.map(({ id, title }) => (
                <label key={id} className="min-w-0 space-y-1 text-xs font-medium text-muted">
                  <span>{title}</span>
                  <NumberInput value={draft[id]!.revenuePlan} onChange={value => setField(id, "revenuePlan", value)}
                    label={`${title}: Выручка, ₽ — план`} mode="decimal" error={errors[id]?.revenuePlan} hint="План на выбранный месяц" />
                </label>
              ))}
            </div>
          </fieldset>
          <HorizontalChartBar percent={revenue.completion ?? 0} className="bg-dark" />
        </>
      )}

      {/* Панель сохранения — когда есть что сохранить или есть результат последнего действия */}
      <div hidden={!dirty && status.kind === "idle"} className="crm-panel">
        <div className="flex flex-wrap items-center justify-between gap-2 p-2.5">
          <div role="status" aria-live="polite" className="min-w-0 flex-1 text-[0.875rem]" data-testid="plan-save-status">
            <StatusText status={status} dirty={dirty} hasErrors={hasErrors} onRetry={() => save()} onLoad={loadServerVersion} onOverwrite={overwrite} directions={directions} />
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={!dirty || pending}
              onClick={() => {
                if (window.confirm("Отменить несохранённые изменения?")) {
                  setDraft(Object.fromEntries(directions.map((d) => [d.id, base[d.id]!.input])));
                  setServerErrors({});
                  setStatus({ kind: "idle" });
                }
              }}
              className="inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-control)] border border-line-strong bg-white px-4 text-[0.875rem] font-medium text-ink hover:border-dark disabled:opacity-50"
            >
              <RotateCcw aria-hidden="true" className="h-4 w-4" />
              <span className="hidden sm:inline">Отменить</span>
            </button>
            <button
              type="button"
              disabled={!dirty || pending || hasErrors}
              onClick={() => save()}
              className="inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-control)] bg-dark px-5 text-[0.875rem] font-medium text-white hover:bg-dark-800 disabled:opacity-50"
            >
              {pending ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Save aria-hidden="true" className="h-4 w-4" />}
              Сохранить
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function Kpi({ title, value, testId }: { title: string; value: string; testId: string }) {
  return (
    <div className="crm-panel min-w-0 px-3 py-2">
      <dt className="text-xs text-muted">{title}</dt>
      <dd className="break-words font-semibold tabular-nums text-ink" data-testid={testId}>{value}</dd>
    </div>
  );
}

function StatusText({
  status,
  dirty,
  hasErrors,
  onRetry,
  onLoad,
  onOverwrite,
  directions,
}: {
  status: Status;
  dirty: boolean;
  hasErrors: boolean;
  onRetry: () => void;
  onLoad: (c: Record<string, PlanSnapshot | null>) => void;
  onOverwrite: (c: Record<string, PlanSnapshot | null>) => void;
  directions: BoardDirection[];
}) {
  if (status.kind === "saving") {
    return (
      <span className="inline-flex items-center gap-2 text-muted">
        <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> Сохранение…
      </span>
    );
  }
  if (status.kind === "error") {
    return (
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-danger">
        <span className="inline-flex items-center gap-1.5">
          <AlertTriangle aria-hidden="true" className="h-4 w-4 shrink-0" /> {status.message}
        </span>
        <button type="button" onClick={onRetry} className="font-medium underline underline-offset-2">
          Повторить
        </button>
      </span>
    );
  }
  if (status.kind === "conflict") {
    const names = Object.keys(status.conflicts)
      .map((id) => directions.find((d) => d.id === id)?.title ?? id)
      .join(", ");
    return (
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-danger">
        <span>Значения ({names}) изменены в другом окне или другим сотрудником. Ничего не сохранено.</span>
        <button type="button" onClick={() => onLoad(status.conflicts)} className="font-medium underline underline-offset-2">
          Загрузить актуальные
        </button>
        <button type="button" onClick={() => onOverwrite(status.conflicts)} className="font-medium underline underline-offset-2">
          Сохранить мои поверх
        </button>
      </span>
    );
  }
  if (hasErrors) return <span className="text-danger">Исправьте значения, отмеченные красным.</span>;
  if (dirty) return <span className="font-medium text-ink">Есть несохранённые изменения</span>;
  if (status.kind === "saved") {
    return (
      <span className="inline-flex items-center gap-1.5 text-success">
        <CheckCircle2 aria-hidden="true" className="h-4 w-4" /> Сохранено в {status.at}
      </span>
    );
  }
  return <span className="text-muted">Все изменения сохранены</span>;
}
