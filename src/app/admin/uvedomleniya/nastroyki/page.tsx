import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { getAdminAccount, requireAdminPage } from "@/lib/admin/auth";
import { describeDbError, query } from "@/lib/db";
import { getMaxConfig, isMaxEnabled } from "@/lib/max/config";
import { getPushConfig } from "@/lib/notifications/config";
import { listRecipients, type Recipient } from "@/lib/notifications/telegram-link";
import { formatMoscowDateTime } from "@/lib/requests/csv";
import { defaultNotificationSettings, getNotificationSettings, notificationTypes, type NotificationSettings } from "@/lib/ops/settings";
import { getTelegramConfig, isTelegramEnabled } from "@/lib/telegram/config";
import { PushToggle } from "@/components/admin/notifications/PushToggle";
import { MessengerLink, NotificationSettingsForm, RemoveRecipient, TestNotification } from "@/components/admin/notifications/SettingsForms";

export const metadata: Metadata = { title: "Настройки уведомлений" };

function Card({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="mt-4 rounded-[var(--radius-card)] bg-white p-5 sm:p-6">
      <h2 id={id} className="text-[1.125rem] font-medium text-ink">
        {title}
      </h2>
      <div className="mt-3">{children}</div>
    </section>
  );
}

export default async function NotificationSettingsPage() {
  await requireAdminPage();
  const account = await getAdminAccount();
  const push = getPushConfig();
  let settings: NotificationSettings = defaultNotificationSettings;
  let recipients: Recipient[] = [];
  let subscriptions = 0;
  try {
    [settings, recipients] = await Promise.all([getNotificationSettings(), listRecipients()]);
    subscriptions = Number((await query<{ count: string }>("SELECT count(*) AS count FROM push_subscriptions"))[0]?.count ?? 0);
  } catch (error) {
    console.error("[admin] notification settings load failed:", describeDbError(error));
  }
  const messengerCards = [
    { id: "telegram", label: "Telegram", ready: isTelegramEnabled(getTelegramConfig()) },
    { id: "max", label: "MAX", ready: isMaxEnabled(getMaxConfig()) },
  ] as const;
  const ownRecipients = recipients.filter((r) => r.account === account || (account === "primary" && r.account === null));

  return (
    <div className="container-page mt-8 max-w-3xl lg:mt-10">
      <Link href="/admin/uvedomleniya" className="inline-flex items-center gap-2 text-[0.9375rem] font-medium text-ink hover:text-bronze-deep">
        <ArrowLeft aria-hidden="true" className="h-4 w-4" />
        Уведомления
      </Link>
      <h1 className="mt-5 text-[2rem] leading-tight">Настройки уведомлений</h1>
      <p className="mt-2 text-muted">
        Служебные уведомления доступны в браузере, Telegram и MAX. Подробности заявок и переписки доступны в CRM по ссылке из уведомления.
      </p>

      <Card id="push" title="Push-уведомления в браузере">
        <p className="mb-3 text-[0.875rem] text-muted">
          Включаются отдельно на каждом устройстве и в каждом браузере. Приходят и при закрытой вкладке, если это
          поддерживают браузер и система; доставка не гарантирована. Подключено устройств: {subscriptions}.
        </p>
        <PushToggle publicKey={push?.publicKey ?? null} />
      </Card>

      {messengerCards.map(({ id, label, ready }) => {
        const linked = ownRecipients.filter((r) => r.transport === id);
        return (
          <Card key={id} id={id} title={`Уведомления в ${label}`}>
            <p className="mb-3 text-sm text-muted">Подключите личный аккаунт через одноразовую ссылку от бота компании.</p>
            <MessengerLink transport={id} disabledReason={ready ? null : `Бот ${label} не настроен на сервере. Проверьте «Настройки каналов».`} />
            {linked.length ? (
              <ul className="mt-4 divide-y divide-line border-t border-line">
                {linked.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                    <span className="text-ink">
                      {r.displayName || `Чат ${r.chatId}`}
                      <span className="ml-2 text-xs text-muted">
                        {r.active ? "подключён" : "отключён"} с {formatMoscowDateTime(r.createdAt)}
                        {r.active && r.account === null ? " · переподключите личный чат для еженедельной сводки" : ""}
                      </span>
                    </span>
                    <RemoveRecipient id={r.id} />
                  </li>
                ))}
              </ul>
            ) : null}
          </Card>
        );
      })}

      <Card id="weekly-digest" title="Еженедельная сводка">
        <p className="text-sm text-muted">Воскресенье, 20:00 по Москве. Сводка за неделю приходит в активные Telegram и MAX, привязанные к аккаунту владельца.</p>
        {account === "primary" ? (
          <ul className="mt-2 space-y-1 text-sm text-ink">
            {messengerCards.map(({ id, label, ready }) => (
              <li key={id}>{label} · {ready && ownRecipients.some((r) => r.transport === id && r.account === account && r.active) ? "сводка подключена" : "требуется подключение"}</li>
            ))}
          </ul>
        ) : null}
      </Card>

      <Card id="types" title="Какие события присылать">
        <NotificationSettingsForm
          types={notificationTypes.map((t) => ({ value: t.value, label: t.label }))}
          selected={settings.transports}
          throttle={settings.messageThrottleMinutes}
        />
      </Card>

      <Card id="test" title="Проверка">
        <TestNotification />
      </Card>
    </div>
  );
}
