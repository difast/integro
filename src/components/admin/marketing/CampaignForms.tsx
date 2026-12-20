"use client";

import { useActionState, useState, type ReactNode } from "react";
import { services } from "@/config/services";
import { deleteMarketingAction, saveBudgetAction, saveCampaignAction, saveExpenseAction, saveRequestCampaignAction, type MarketingDeletion } from "@/app/admin/marketing/campaign-actions";
import { adPlatforms, adStatuses, contactTypes, type AdExpense, type Campaign, type ContactType } from "@/lib/marketing/campaigns";
import { ActionMessage } from "@/components/admin/RequestEditor";
import { buttonClass } from "@/components/ui/Button";
import type { ActionState } from "@/app/admin/actions";

const initial: ActionState = { status: "idle" };
const input = "mt-1.5 block min-h-12 w-full min-w-0 rounded-[var(--radius-control)] border border-line-strong bg-white px-3 py-2.5 text-base text-ink focus:border-dark";
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block min-w-0 text-base font-medium text-ink">{label}{children}</label>;
}
function Save({ pending, state, label }: { pending: boolean; state: ActionState; label: string }) {
  return <div className="flex flex-wrap items-center gap-2">
    <button disabled={pending} className={buttonClass("primary", "px-4 text-base")}>{pending ? "Сохраняем…" : label}</button>
    <ActionMessage state={state} />
  </div>;
}

export function MarketingDeleteForm({ target, label, confirmation }: {
  target: MarketingDeletion; label: string; confirmation: string;
}) {
  const [state, action, pending] = useActionState(deleteMarketingAction.bind(null, target), initial);
  return <form action={action} onSubmit={event => {
    if (!window.confirm(confirmation)) event.preventDefault();
  }}>
    <button type="submit" disabled={pending} className="min-h-11 rounded-lg border border-line px-3 text-base font-medium text-danger hover:bg-mist disabled:opacity-50">
      {pending ? "Удаляем…" : label}
    </button>
    {state.status === "error" && <ActionMessage state={state} />}
  </form>;
}

export function CampaignForm({ id, campaign, today }: { id: string; campaign?: Campaign; today: string }) {
  const [state, action, pending] = useActionState(saveCampaignAction.bind(null,id,campaign?.revision ?? null),initial);
  return <form action={action} className="mt-4 space-y-4">
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Площадка">{campaign ?
        <><input type="hidden" name="platform" value={campaign.platform} /><span className="mt-1 block py-2">{adPlatforms[campaign.platform]}</span></> :
        <select className={input} name="platform">{Object.entries(adPlatforms).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select>}
      </Field>
      <Field label="Название кампании"><input className={input} name="title" required maxLength={100} placeholder="Например, экспертиза после залива" defaultValue={campaign?.title} /></Field>
      <Field label="Дата начала"><input className={input} name="starts" type="date" required defaultValue={campaign?.starts_on ?? today} /></Field>
      <Field label="Статус"><select className={input} name="status" defaultValue={campaign?.status ?? "planned"}>
        {Object.entries(adStatuses).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></Field>
    </div>
    <details className="border-t border-line pt-2" open={campaign ? true : undefined}>
      <summary className="cursor-pointer py-2 font-medium">Подробности размещения</summary>
      <div className="mt-2 grid gap-4 sm:grid-cols-2">
        <Field label="Услуга и страница сайта"><select className={input} name="service" defaultValue={campaign?.service ?? ""}>
          <option value="">Все услуги · главная</option>{services.map(service => <option key={service.slug} value={service.slug}>{service.title}</option>)}</select></Field>
        <Field label="Дата окончания"><input className={input} name="ends" type="date" defaultValue={campaign?.ends_on ?? ""} /></Field>
        <Field label="Аккаунт или место размещения"><input className={input} name="placement" maxLength={160} defaultValue={campaign?.placement ?? ""} /></Field>
        <Field label="Ссылка на объявление или пост"><input className={input} name="publication" type="url" maxLength={1500} defaultValue={campaign?.publication_url ?? ""} /></Field>
        <Field label="Дата публикации"><input className={input} name="published" type="date" defaultValue={campaign?.published_on ?? ""} /></Field>
      </div>
    </details>
    <Save pending={pending} state={state} label={campaign ? "Сохранить кампанию" : "Добавить кампанию"} />
  </form>;
}

export function BudgetForm({ campaign, month, amount }: { campaign: string; month: string; amount: number | null }) {
  const [state, action, pending] = useActionState(saveBudgetAction.bind(null,campaign,month),initial);
  return <form action={action} className="space-y-3">
    <Field label="План на выбранный месяц, ₽"><input className={input} inputMode="decimal" name="planned" defaultValue={amount ?? ""} /></Field>
    <Save pending={pending} state={state} label="Сохранить бюджет" />
  </form>;
}

export function ExpenseForm({ id, campaigns, month, today, expense }: {
  id: string; campaigns?: Pick<Campaign, "id" | "title" | "platform">[]; month: string; today: string; expense?: AdExpense;
}) {
  const [amount, setAmount] = useState(expense?.amount ?? "");
  const [description, setDescription] = useState(expense?.description ?? "");
  const [paidOn, setPaidOn] = useState(expense?.paid_on ?? (today.startsWith(month) ? today : ""));
  const [placementMonth, setPlacementMonth] = useState(expense && expense.month !== expense.paid_on.slice(0, 7) ? expense.month : "");
  const [campaign, setCampaign] = useState(campaigns?.length === 1 ? campaigns[0]!.id : "");
  const [state, action, pending] = useActionState(async (previous: ActionState, data: FormData) => {
    const result = await saveExpenseAction(id, expense?.campaign_id ?? null, expense?.revision ?? null, previous, data);
    if (result.status === "success" && !expense) {
      setAmount("");
      setDescription("");
      setPlacementMonth("");
    }
    return result;
  }, initial);
  return <form action={action} className="space-y-4">
    <fieldset disabled={pending} className="grid min-w-0 gap-4 sm:grid-cols-2">
      {campaigns && <div className="sm:col-span-2">
        <Field label="Кампания"><select className={input} name="campaign" required value={campaign} onChange={event => setCampaign(event.target.value)}>
          <option value="">Выберите кампанию</option>
          {campaigns.map(item => <option key={item.id} value={item.id}>{item.title} · {adPlatforms[item.platform]}</option>)}
        </select></Field>
      </div>}
      <Field label="Сумма, ₽"><input className={input} name="amount" inputMode="decimal" maxLength={24} required value={amount} onChange={event => setAmount(event.target.value)} /></Field>
      <Field label="Дата оплаты"><input className={input} name="paidOn" type="date" max={today} required value={paidOn} onChange={event => setPaidOn(event.target.value)} /></Field>
      <details className="sm:col-span-2" open={expense?.description || (expense && expense.month !== expense.paid_on.slice(0, 7)) ? true : undefined}>
        <summary className="cursor-pointer py-2 font-medium">Месяц размещения и примечание</summary>
        <div className="mt-2 grid gap-4 sm:grid-cols-2">
          <Field label="Месяц размещения"><input className={input} name="month" type="month" value={placementMonth} onChange={event => setPlacementMonth(event.target.value)} /></Field>
          <Field label="Примечание"><input className={input} name="description" maxLength={200} value={description} onChange={event => setDescription(event.target.value)} /></Field>
        </div>
        <p className="mt-2 text-muted">Если месяц размещения пустой, используется месяц оплаты.</p>
      </details>
    </fieldset>
    <Save pending={pending} state={state} label={expense ? "Сохранить оплату" : "Записать оплату"} />
  </form>;
}

export function RequestCampaignForm({ request, campaigns, selected, contact }: {
  request: string; campaigns: Pick<Campaign,"id"|"title"|"platform">[]; selected: string; contact: ContactType | null;
}) {
  const [state, action, pending] = useActionState(saveRequestCampaignAction.bind(null,request),initial);
  const [choice, setChoice] = useState(selected);
  return <form action={action} className="mt-3 space-y-3">
    <Field label="Источник заявки"><select className={input} name="campaign" value={choice} onChange={event => setChoice(event.target.value)}>
      <option value="auto">Определять по UTM</option><option value="exclude">Источник не подтверждён</option>
      {campaigns.map(campaign => <option key={campaign.id} value={campaign.id}>{adPlatforms[campaign.platform]} · {campaign.title}</option>)}
    </select></Field>
    {choice !== "auto" && choice !== "exclude" && <Field label="Тип контакта">
      <select name="contact" className={input} defaultValue={contact ?? "other"}>
        {Object.entries(contactTypes).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </Field>}
    <Save pending={pending} state={state} label="Сохранить источник" />
  </form>;
}
