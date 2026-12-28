import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { CheckCircle2, ChevronRight, CircleAlert, CircleDashed, ListChecks } from "lucide-react";
import { requireAdminPage } from "@/lib/admin/auth";
import { getBackupConfig, isScheduledBackupEnabled } from "@/lib/backup/config";
import { listBackupRuns, type BackupRun } from "@/lib/backup/run";
import { describeDbError } from "@/lib/db";
import { getMaxConfig, isMaxEnabled } from "@/lib/max/config";
import { getPushConfig } from "@/lib/notifications/config";
import {
  getChannelHealth,
  getIntegrationStatuses,
  getNotificationHealth,
  listFailedOperations,
  type ChannelHealth,
  type FailedOperation,
  type NotificationHealth,
  type StatusRow,
} from "@/lib/ops/dashboard";
import { monitorChannelLabels } from "@/lib/ops/monitor";
import { getRetentionSettings, type RetentionSettings } from "@/lib/ops/retention";
import { formatMoscowDateTime } from "@/lib/requests/csv";
import { getTelegramConfig, isTelegramEnabled } from "@/lib/telegram/config";
import { AutoRefresh } from "@/components/admin/chat/AutoRefresh";
import { BackupButtons, CheckNow, RetentionForm, RetryOperation } from "@/components/admin/system/SystemForms";
import { buttonClass } from "@/components/ui/Button";

export const metadata: Metadata = { title: "Система и интеграции" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const periods = [
  { value: "1", label: "Сутки" },
  { value: "7", label: "7 дней" },
  { value: "30", label: "30 дней" },
];

const when = (date: Date | null | undefined) => (date ? `${formatMoscowDateTime(date)} МСК` : "—");

function Card({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="crm-panel min-w-0 p-4 sm:p-5">
      <h3 id={id} className="crm-panel-heading scroll-mt-24">{title}</h3>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Dl({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="divide-y divide-line">
      {rows.map(([label, value]) => (
        <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 text-sm">
          <dt className="text-muted">{label}</dt>
          <dd className="min-w-0 max-w-full wrap-anywhere tabular-nums text-ink">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function StateBadge({ state, text }: { state: "ok" | "error" | "off"; text: string }) {
  const Icon = state === "ok" ? CheckCircle2 : state === "error" ? CircleAlert : CircleDashed;
  const tone = state === "ok" ? "bg-mist text-ink" : state === "error" ? "bg-danger/10 text-danger" : "bg-mist/70 text-muted";
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${tone}`}>
      <Icon aria-hidden="true" className="h-4 w-4" />
      {text}
    </span>
  );
}

function channelState(enabled: boolean, statuses: Record<string, StatusRow>, channel: string): { state: "ok" | "error" | "off"; text: string } {
  if (!enabled) return { state: "off", text: "Не настроен" };
  const operations = ["check", "send_message", "process_event"].map((operation) => statuses[`${channel}:${operation}`]);
  if (operations.some((entry) => entry?.lastErrorAt && (!entry.lastOkAt || entry.lastErrorAt > entry.lastOkAt))) {
    return { state: "error", text: "Есть ошибки" };
  }
  return operations.some((entry) => entry?.lastOkAt) ? { state: "ok", text: "Работает" } : { state: "off", text: "Ещё не проверен" };
}

function ChannelCard({ channel, title, health, statuses }: { channel: "max" | "telegram"; title: string; health: ChannelHealth; statuses: Record<string, StatusRow> }) {
  const s = (op: string) => statuses[`${channel}:${op}`];
  const check = s("check");
  const lastProblem = [s("check"), s("webhook"), s("process_event"), s("send_message")]
    .filter((x): x is StatusRow => Boolean(x?.lastErrorAt))
    .sort((a, b) => b.lastErrorAt!.getTime() - a.lastErrorAt!.getTime())[0];
  return (
    <Card id={`ch-${channel}`} title={title}>
      <dl className="mb-3 grid grid-cols-2 gap-2">
        <div className="rounded-[var(--radius-control)] bg-mist px-3 py-2">
          <dt className="text-xs text-muted">Ошибки за период</dt>
          <dd className="mt-1 text-lg font-semibold tabular-nums text-ink">{health.errors}</dd>
        </div>
        <div className="rounded-[var(--radius-control)] bg-mist px-3 py-2">
          <dt className="text-xs text-muted">В очереди на отправку</dt>
          <dd className="mt-1 text-lg font-semibold tabular-nums text-ink">{health.pendingSends}</dd>
        </div>
      </dl>
      <Dl
        rows={[
          ["Последнее событие (Webhook)", when(health.lastEventAt)],
          ["Последняя успешная обработка", when(s("process_event")?.lastOkAt)],
          ["Последняя успешная отправка", when(s("send_message")?.lastOkAt)],
          ["Проверка подключения", check?.lastOkAt && (!check.lastErrorAt || check.lastOkAt > check.lastErrorAt) ? `успешно, ${when(check.lastOkAt)}` : check?.lastErrorAt ? `ошибка, ${when(check.lastErrorAt)}` : "ещё не выполнялась"],
          ["Неотправленные сообщения", `${health.failedSends} (результат неизвестен: ${health.unknownSends})`],
          ["События: повторяются / не обработаны", `${health.retryingEvents} / ${health.failedEvents}`],
          ["Повторные доставки (дубли отсечены)", health.duplicates],
        ]}
      />
      {lastProblem ? (
        <p className="mt-3 rounded-[var(--radius-control)] bg-mist px-3 py-2 text-[0.8125rem] break-words text-ink">
          Последняя ошибка ({when(lastProblem.lastErrorAt)}): {lastProblem.lastError}
        </p>
      ) : null}
    </Card>
  );
}

function backupState(runs: BackupRun[], scheduled: boolean): { state: "ok" | "error" | "off"; text: string } {
  const last = runs[0];
  if (!last) return { state: scheduled ? "error" : "off", text: scheduled ? "Копий ещё нет" : "Не настроено" };
  if (last.status === "failed") return { state: "error", text: "Последняя копия не создана" };
  if (last.status === "running") return { state: "off", text: "Создаётся…" };
  const ageHours = (Date.now() - last.startedAt.getTime()) / 3_600_000;
  return ageHours > 30 && scheduled ? { state: "error", text: "Копия устарела" } : { state: "ok", text: "В порядке" };
}

export default async function SystemPage({ searchParams }: Props) {
  const account = await requireAdminPage();
  const params = await searchParams;
  const period = periods.find((p) => p.value === params.period)?.value ?? "7";
  const days = Number(period);
  const backup = getBackupConfig();
  const maxOn = isMaxEnabled(getMaxConfig());
  const tgOn = isTelegramEnabled(getTelegramConfig());

  let data: {
    statuses: Record<string, StatusRow>;
    max: ChannelHealth;
    telegram: ChannelHealth;
    notifications: NotificationHealth;
    failed: FailedOperation[];
    runs: BackupRun[];
    retention: RetentionSettings;
  } | null = null;
  try {
    const [statuses, max, telegram, notifications, failed, runs, retention] = await Promise.all([
      getIntegrationStatuses(),
      getChannelHealth("max", days),
      getChannelHealth("telegram", days),
      getNotificationHealth(days),
      listFailedOperations(),
      listBackupRuns(),
      getRetentionSettings(),
    ]);
    data = { statuses, max, telegram, notifications, failed, runs, retention };
  } catch (error) {
    console.error("[admin] system page failed:", describeDbError(error));
  }

  if (!data) {
    return (
      <div className="container-page mt-10">
        <div role="alert" className="rounded-[var(--radius-card)] border-l-[3px] border-danger bg-white p-6">
          <h1 className="text-[1.25rem]">База данных недоступна</h1>
          <p className="mt-2 text-muted">Проверьте DATABASE_URL и состояние базы в панели Timeweb.</p>
        </div>
      </div>
    );
  }

  const { statuses, notifications, failed, runs, retention } = data;
  const backupScheduled = isScheduledBackupEnabled(backup);
  const overview = [
    { title: "Telegram", href: "#ch-telegram", badge: channelState(tgOn, statuses, "telegram") },
    { title: "MAX", href: "#ch-max", badge: channelState(maxOn, statuses, "max") },
    { title: "Авито", href: "#ch-avito", badge: { state: "off" as const, text: "Ожидает подключения" } },
    {
      title: "Уведомления",
      href: "#notif",
      badge: notifications.failed
        ? { state: "error" as const, text: "Есть недоставленные" }
        : { state: "ok" as const, text: "Без ошибок за период" },
    },
    { title: "Резервные копии", href: "#backup", badge: backupState(runs, backupScheduled) },
  ];

  return (
    <div className="container-page mt-8 lg:mt-10">
      <AutoRefresh intervalMs={60_000} />
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="crm-page-title">Система и интеграции</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted">Подключение Telegram и MAX проверяется автоматически раз в 30 минут.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <CheckNow />
          <Link href="/admin/sistema/zhurnal" className={buttonClass("outline", "min-h-10 bg-white px-4")}>
            <ListChecks aria-hidden="true" className="h-4 w-4" />
            Журнал ошибок
          </Link>
        </div>
      </div>

      <section aria-labelledby="overview" className="mt-6">
        <h2 id="overview" className="text-lg font-semibold text-ink">Состояние сервисов</h2>
        <ul className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
          {overview.map(({ title, href, badge }) => (
            <li key={href}>
              <a href={href} className="crm-panel block h-full p-3 hover:bg-mist/50 sm:p-4">
                <span className="mb-2 flex items-center justify-between gap-2 text-sm font-semibold text-ink">
                  {title}
                  <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted" />
                </span>
                <StateBadge {...badge} />
              </a>
            </li>
          ))}
        </ul>
        <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <a href="#failed" className="text-link">Неуспешные операции</a>
          <a href="#retention" className="text-link">Сроки хранения</a>
        </div>
      </section>

      <section aria-labelledby="failed" className="crm-panel mt-6 p-4 sm:p-5">
        <h2 id="failed" className="crm-panel-heading scroll-mt-24">
          Неуспешные операции
        </h2>
        <p className="mt-1 text-[0.8125rem] text-muted">
          Здесь можно повторить обработку событий и доставку уведомлений. Ответы клиентам повторно отправляются из карточки диалога.
        </p>
        {failed.length === 0 ? (
          <p className="mt-3 text-[0.9375rem] text-muted">Неуспешных операций нет.</p>
        ) : (
          <ul className="mt-3 divide-y divide-line">
            {failed.map((op) => (
              <li key={`${op.kind}-${op.id}`} className="flex flex-wrap items-start justify-between gap-3 py-2.5">
                <span className="min-w-0 wrap-anywhere text-[0.9375rem]">
                  <span className="text-ink">{op.title}</span>
                  <span className="ml-2 text-[0.8125rem] text-muted">
                    {monitorChannelLabels[op.channel as keyof typeof monitorChannelLabels] ?? op.channel} · {when(op.at)}
                  </span>
                  {op.error ? <span className="block text-[0.8125rem] break-words text-danger">{op.error}</span> : null}
                </span>
                <RetryOperation kind={op.kind} id={op.id} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="channels-title" className="mt-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="channels-title" className="text-lg font-semibold text-ink">Связь с клиентами и уведомления</h2>
          <nav aria-label="Период" className="crm-panel px-3">
            <ul className="flex flex-wrap gap-x-3">
              {periods.map((p) => (
                <li key={p.value}>
                  <Link href={`/admin/sistema?period=${p.value}`} aria-current={period === p.value ? "page" : undefined} className="crm-status-tab">
                    {p.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>
        <div className="mt-3 grid gap-4 xl:grid-cols-2">
          <ChannelCard channel="telegram" title="Telegram" health={data.telegram} statuses={statuses} />
          <ChannelCard channel="max" title="MAX" health={data.max} statuses={statuses} />

          <Card id="ch-avito" title="Авито">
            <Dl rows={[
              ["Подключение", "Ожидает доступа к API сообщений"],
              ["Последний приём сообщения", when(statuses["avito:process_event"]?.lastOkAt)],
              ["Последняя успешная отправка", when(statuses["avito:send_message"]?.lastOkAt)],
            ]} />
            <div className="mt-3 flex flex-wrap gap-4 text-sm">
              <Link href="/admin/obrashcheniya/nastroyki#avito" className="text-link">Настройки каналов</Link>
              <Link href="/admin/sistema/zhurnal?channel=avito" className="text-link">Журнал Авито</Link>
            </div>
          </Card>

          <Card id="notif" title="Уведомления сотрудникам">
            <Dl
              rows={[
                ["Push: настроен на сервере", getPushConfig() ? "да" : "нет (VAPID_*)"],
                ["Push: подключено устройств", notifications.pushSubscriptions],
                ["Получатели в мессенджерах", notifications.telegramRecipients],
                ["Доставлено за период", notifications.sent],
                ["В очереди", notifications.pending],
                ["Не доставлено за период", notifications.failed],
                ["Последняя доставка push", when(statuses["push:notify"]?.lastOkAt)],
                ["Последняя доставка в Telegram", when(statuses["telegram_admin:notify"]?.lastOkAt)],
                ["Последняя доставка в MAX", when(statuses["max_admin:notify"]?.lastOkAt)],
              ]}
            />
            <Link href="/admin/uvedomleniya/nastroyki" className="mt-3 inline-block text-[0.875rem] text-link">
              Настройки уведомлений
            </Link>
          </Card>
        </div>
      </section>

      <section aria-labelledby="storage-title" className="mt-6">
        <h2 id="storage-title" className="text-lg font-semibold text-ink">Копии и хранение данных</h2>
        <div className="mt-3 grid items-start gap-4 xl:grid-cols-2">
          <Card id="backup" title="Резервные копии">
            <Dl
              rows={[
                ["Ключ шифрования", backup.key ? "задан" : "не задан"],
                ["Внешнее хранилище", backup.s3 ? `${backup.s3.endpoint} / ${backup.s3.bucket}` : "не настроено"],
                ["Расписание", backupScheduled ? `ежедневно в ${backup.hourMsk}:00 МСК, хранить ${backup.retentionDays} дн.` : "выключено"],
                ["Последняя успешная", when(runs.find((r) => r.status === "ok")?.startedAt)],
              ]}
            />
            {backup.problems.length ? <p className="mt-2 text-[0.8125rem] text-danger">{backup.problems.join(" ")}</p> : null}
            {account === "primary" && <div className="mt-4">
              <BackupButtons s3Ready={Boolean(backup.s3)} keyReady={Boolean(backup.key)} />
            </div>}
            {runs.length ? (
              <ul className="mt-4 divide-y divide-line border-t border-line text-[0.8125rem]" aria-label="Последние запуски">
                {runs.slice(0, 5).map((run) => (
                  <li key={run.id} className="flex flex-wrap justify-between gap-2 py-2">
                    <span className="min-w-0 wrap-anywhere text-ink">
                      {when(run.startedAt)} · {run.trigger === "schedule" ? "по расписанию" : "вручную"}
                    </span>
                    <span className={`min-w-0 max-w-full wrap-anywhere ${run.status === "failed" ? "text-danger" : "text-muted"}`}>
                      {run.status === "ok"
                        ? `${Math.round((run.sizeBytes ?? 0) / 1024)} КБ, строк ${run.rowCount}${run.location ? `, ${run.location}` : ""}`
                        : run.status === "failed"
                          ? `ошибка: ${run.error}`
                          : "создаётся"}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </Card>
          <Card id="retention" title="Сроки хранения">
            <p className="mb-4 text-sm text-muted">
              Уведомления удаляются через 90 дней, журнал — через 180 дней, история копий — через год.
              Сроки автоматического удаления закрытых диалогов и завершённых или отклонённых заявок задаются ниже.
            </p>
            <RetentionForm chatDays={retention.chatDays} requestDays={retention.requestDays} />
          </Card>
        </div>
      </section>
    </div>
  );
}
