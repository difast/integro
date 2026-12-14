"use client";

import { useActionState } from "react";
import { Link2, Loader2, Send, Trash2 } from "lucide-react";
import { createMessengerLinkAction, markRead, removeRecipientAction, saveSettings, sendTestNotification, type LinkState } from "@/app/admin/uvedomleniya/actions";
import type { ActionState } from "@/app/admin/actions";
import { ActionMessage } from "@/components/admin/RequestEditor";
import { buttonClass } from "@/components/ui/Button";

const initial: ActionState = { status: "idle" };

const transports = [
  { name: "push", label: "Push" },
  { name: "telegram", label: "Telegram" },
  { name: "max", label: "MAX" },
] as const;

export function MessengerLink({ transport, disabledReason }: { transport: "telegram" | "max"; disabledReason: string | null }) {
  const [state, action, pending] = useActionState<LinkState>(createMessengerLinkAction.bind(null, transport), initial);
  const label = transport === "max" ? "MAX" : "Telegram";
  if (disabledReason) return <p className="text-[0.9375rem] text-muted">{disabledReason}</p>;
  return (
    <form action={action} className="space-y-3">
      <button type="submit" disabled={pending} className={buttonClass("primary", "min-h-11 px-5")}>
        {pending ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Link2 aria-hidden="true" className="h-4 w-4" />}
        {transport === "telegram" ? "Создать ссылку для подключения" : "Подключить MAX"}
      </button>
      {state.url ? (
        <div className="space-y-2 rounded-[var(--radius-control)] bg-mist px-4 py-3 text-sm text-ink">
          <p>
            <a href={state.url} target="_blank" rel="noopener noreferrer" className="font-medium text-link underline underline-offset-2" data-testid={transport === "telegram" ? "tg-link" : "max-link"}>
              Открыть бота в {label}
            </a>{" "}и нажать «Старт».
          </p>
          {state.code ? <p>Если привязка не сработала автоматически, отправьте боту в личном чате этот код <code className="break-all">{state.code}</code></p> : null}
        </div>
      ) : null}
      <ActionMessage state={state} />
    </form>
  );
}

export function RemoveRecipient({ id }: { id: string }) {
  const [state, action, pending] = useActionState(removeRecipientAction, initial);
  return (
    <form action={action} className="inline">
      <input type="hidden" name="id" value={id} />
      <button type="submit" disabled={pending} className="inline-flex items-center gap-1 text-[0.8125rem] text-danger">
        <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
        Отключить
      </button>
      {state.status === "error" ? <span className="ml-2 text-[0.8125rem] text-danger">{state.message}</span> : null}
    </form>
  );
}

export function TestNotification() {
  const [state, action, pending] = useActionState(sendTestNotification, initial);
  return (
    <form action={action} className="space-y-3">
      <button type="submit" disabled={pending} className={buttonClass("outline", "min-h-11 bg-white px-5")}>
        {pending ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Send aria-hidden="true" className="h-4 w-4" />}
        Отправить тестовое уведомление
      </button>
      <ActionMessage state={state} />
    </form>
  );
}

export function NotificationSettingsForm({
  types,
  selected,
  throttle,
}: {
  types: { value: string; label: string }[];
  selected: { push: string[]; telegram: string[]; max: string[] };
  throttle: number;
}) {
  const [state, action, pending] = useActionState(saveSettings, initial);
  return (
    <form action={action} className="space-y-5">
      <div className="relative overflow-x-auto">
        <table className="w-full min-w-[460px] border-collapse text-left text-[0.9375rem]">
          <thead>
            <tr className="border-b border-line text-[0.8125rem] text-muted">
              <th scope="col" className="py-2 pr-3 font-medium">Событие</th>
              {transports.map(({ name, label }) => <th key={name} scope="col" className="px-2 py-2 text-center font-medium">{label}</th>)}
            </tr>
          </thead>
          <tbody>
            {types.map((type) => (
              <tr key={type.value} className="border-b border-line last:border-0">
                <th scope="row" className="py-2.5 pr-3 font-normal text-ink">{type.label}</th>
                {transports.map(({ name: transport, label }) => (
                  <td key={transport} className="px-3 py-2.5 text-center">
                    <input
                      type="checkbox"
                      name={transport}
                      value={type.value}
                      defaultChecked={selected[transport].includes(type.value)}
                      aria-label={`${type.label}: ${label}`}
                      className="h-4 w-4 accent-[var(--color-dark)]"
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[0.8125rem] text-muted">В центре уведомлений админки показываются все события независимо от этих настроек.</p>
      <label className="block max-w-xs text-[0.9375rem] text-ink">
        «Новое сообщение» по одному диалогу — не чаще одного раза за, минут
        <input
          type="number"
          name="throttle"
          min={1}
          max={1440}
          defaultValue={throttle}
          className="mt-2 block w-full rounded-[var(--radius-control)] border border-line-strong bg-white px-3.5 py-2.5 text-ink focus:border-dark focus:outline-none"
        />
      </label>
      <ActionMessage state={state} />
      <button type="submit" disabled={pending} className={buttonClass("primary", "min-h-11 px-5")}>
        {pending ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : null}
        Сохранить настройки
      </button>
    </form>
  );
}

export function MarkReadButton({ id, label = "Прочитано" }: { id: string; label?: string }) {
  const [state, action, pending] = useActionState(markRead, initial);
  return (
    <form action={action} className="inline">
      <input type="hidden" name="id" value={id} />
      <button type="submit" disabled={pending} className={id === "all" ? buttonClass("outline", "min-h-10 bg-white px-4") : "text-[0.8125rem] text-link"}>
        {label}
      </button>
      {state.status === "error" ? <span className="ml-2 text-[0.8125rem] text-danger">{state.message}</span> : null}
    </form>
  );
}
