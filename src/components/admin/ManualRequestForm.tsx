"use client";

import { useActionState, useState } from "react";
import { Loader2 } from "lucide-react";
import { createManualRequest, type ActionState } from "@/app/admin/actions";
import { ActionMessage } from "@/components/admin/RequestEditor";
import { buttonClass } from "@/components/ui/Button";
import { requestDirections } from "@/lib/requests/directions";
import { adPlatforms, type Campaign } from "@/lib/marketing/campaigns";

const initial: ActionState = { status: "idle" };
export const requestFieldControl =
  "mt-1.5 block min-h-11 w-full min-w-0 rounded-[var(--radius-control)] border border-line-strong bg-white px-3.5 py-2.5 text-[0.9375rem] text-ink transition-colors focus:border-dark focus-visible:outline-2 focus-visible:outline-dark disabled:bg-mist disabled:text-muted motion-reduce:transition-none";

export function RequestEmailFields({ email = "", unavailable = false }: { email?: string; unavailable?: boolean }) {
  const [value, setValue] = useState(email);
  const [noEmail, setNoEmail] = useState(unavailable);
  return <div className="min-w-0 space-y-2 text-sm text-ink">
    <label className="block font-medium">
      Электронная почта
      <input name="email" type="email" maxLength={120} value={value} disabled={noEmail}
        onChange={event => setValue(event.target.value)} className={requestFieldControl} />
    </label>
    <label className="inline-flex min-h-8 cursor-pointer items-center gap-2">
      <input name="emailUnavailable" type="checkbox" className="size-4 accent-dark" checked={noEmail}
        onChange={event => setNoEmail(event.target.checked)} />
      У клиента нет почты
    </label>
  </div>;
}

export function ManualRequestForm({ channels, campaigns = [], chatClientId, defaults }: {
  channels: { value: string; label: string }[];
  campaigns?: Pick<Campaign, "id" | "title" | "platform">[];
  chatClientId?: string;
  defaults?: { name?: string; phone?: string; sourceNote?: string; channel?: string; campaign?: string };
}) {
  const [state, action, pending] = useActionState(createManualRequest, initial);
  const [draft, setDraft] = useState({
    name: defaults?.name ?? "", phone: defaults?.phone ?? "", channel: defaults?.channel ?? "", service: "", campaign: defaults?.campaign ?? "",
    message: "", sourceNote: defaults?.sourceNote ?? "",
  });
  const input = (key: keyof typeof draft) => ({
    name: key,
    value: draft[key],
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      setDraft(previous => ({ ...previous, [key]: event.target.value })),
  });
  const label = "block min-w-0 text-sm font-medium text-ink";

  return <form action={action} className="space-y-5">
    <fieldset disabled={pending} className="min-w-0 space-y-5">
      {chatClientId && <input type="hidden" name="chatClientId" value={chatClientId} />}
      <div>
        <h2 className="crm-panel-heading">Контакты клиента</h2>
        <div className="mt-3 grid items-start gap-3 sm:grid-cols-2">
          <label className={label}>Имя клиента<input {...input("name")} maxLength={100} className={requestFieldControl} /></label>
          <label className={label}>Телефон<input {...input("phone")} type="tel" maxLength={30} className={requestFieldControl} /></label>
          <RequestEmailFields />
        </div>
      </div>
      <div className="border-t border-line pt-4">
        <h2 className="crm-panel-heading">Обращение</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {!chatClientId && <label className={label}>Канал обращения
            <select {...input("channel")} className={requestFieldControl}>
              <option value="">Не выбран</option>
              {channels.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>}
          <label className={label}>Направление
            <select {...input("service")} className={requestFieldControl}>
              <option value="">Не выбрано</option>
              {requestDirections.map(item => <option key={item.slug} value={item.slug}>{item.title}</option>)}
            </select>
          </label>
          {campaigns.length > 0 && <label className={label}>Рекламная кампания
            <select {...input("campaign")} className={requestFieldControl}>
              <option value="">Без привязки</option>
              {campaigns.map(item => <option key={item.id} value={item.id}>{item.title} · {adPlatforms[item.platform]}</option>)}
            </select>
          </label>}
          <label className={label}>Уточнение источника
            <input {...input("sourceNote")} maxLength={200} placeholder="Например, объявление на Авито" className={requestFieldControl} />
          </label>
          <label className={`${label} sm:col-span-2`}>Суть обращения
            <textarea {...input("message")} maxLength={3000} rows={3} className={`${requestFieldControl} resize-y`} />
          </label>
        </div>
      </div>
    </fieldset>
    <p className="text-sm text-muted">При ручной регистрации согласие на обработку персональных данных фиксирует сотрудник.</p>
    <ActionMessage state={state} />
    <button type="submit" disabled={pending} className={buttonClass("primary", "min-h-11 w-full px-5 sm:w-auto motion-safe:active:scale-[0.98]")}>
      {pending && <Loader2 aria-hidden="true" className="size-4 animate-spin" />}
      {pending ? "Создаём…" : "Создать заявку"}
    </button>
  </form>;
}
