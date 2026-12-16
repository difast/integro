"use client";

import { useActionState, useState, type ReactNode } from "react";
import { services } from "@/config/services";
import { saveBudgetAction, saveCampaignAction, saveExpenseAction, saveRequestCampaignAction } from "@/app/admin/marketing/campaign-actions";
import { adPlatforms, adStatuses, contactTypes, type AdExpense, type Campaign, type ContactType } from "@/lib/marketing/campaigns";
import { ActionMessage } from "@/components/admin/RequestEditor";
import { buttonClass } from "@/components/ui/Button";
import type { ActionState } from "@/app/admin/actions";

const initial: ActionState = { status: "idle" };
const input = "mt-1 block min-h-10 w-full min-w-0 rounded-[var(--radius-control)] border border-line-strong bg-white px-3 py-2 text-sm text-ink";
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block min-w-0 text-sm font-medium text-ink">{label}{children}</label>;
}
function Save({ pending, state, label }: { pending: boolean; state: ActionState; label: string }) {
  return <div className="flex flex-wrap items-center gap-2">
    <button disabled={pending} className={buttonClass("primary", "min-h-9 px-3 py-2 text-sm")}>{pending ? "Сохраняем…" : label}</button>
    <ActionMessage state={state} />
  </div>;
}

export function CampaignForm({ id, campaign, today }: { id: string; campaign?: Campaign; today: string }) {
  const [state, action, pending] = useActionState(saveCampaignAction.bind(null,id,campaign?.revision ?? null),initial);
  return <form action={action} className="mt-3 space-y-3">
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <Field label="Название"><input className={input} name="title" required maxLength={100} defaultValue={campaign?.title} /></Field>
      <Field label="Площадка">{campaign ?
        <><input type="hidden" name="platform" value={campaign.platform} /><span className="mt-1 block py-2">{adPlatforms[campaign.platform]}</span></> :
        <select className={input} name="platform">{Object.entries(adPlatforms).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select>}
      </Field>
      <Field label="Статус"><select className={input} name="status" defaultValue={campaign?.status ?? "planned"}>
        {Object.entries(adStatuses).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></Field>
      <Field label="Услуга и страница сайта"><select className={input} name="service" defaultValue={campaign?.service ?? ""}>
        <option value="">Все услуги · главная</option>{services.map(service => <option key={service.slug} value={service.slug}>{service.title}</option>)}</select></Field>
      <Field label="Начало"><input className={input} name="starts" type="date" required defaultValue={campaign?.starts_on ?? today} /></Field>
      <Field label="Окончание"><input className={input} name="ends" type="date" defaultValue={campaign?.ends_on ?? ""} /></Field>
      <Field label="Аккаунт, сообщество или место размещения"><input className={input} name="placement" maxLength={160} defaultValue={campaign?.placement ?? ""} /></Field>
      <Field label="Ссылка на объявление или пост"><input className={input} name="publication" type="url" maxLength={1500} defaultValue={campaign?.publication_url ?? ""} /></Field>
      <Field label="Дата публикации"><input className={input} name="published" type="date" defaultValue={campaign?.published_on ?? ""} /></Field>
    </div>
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

export function ExpenseForm({ id, campaign, month, today, expense }: { id: string; campaign: string; month: string; today: string; expense?: AdExpense }) {
  const [state, action, pending] = useActionState(saveExpenseAction.bind(null,id,campaign,expense?.revision ?? null),initial);
  return <form action={action} className="space-y-3">
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Сумма, ₽"><input className={input} name="amount" inputMode="decimal" required defaultValue={expense?.amount} /></Field>
      <Field label="Дата оплаты"><input className={input} name="paidOn" type="date" max={today} required defaultValue={expense?.paid_on ?? today} /></Field>
      <Field label="Месяц размещения"><input className={input} name="month" type="month" required defaultValue={expense?.month ?? month} /></Field>
      <Field label="Примечание"><input className={input} name="description" maxLength={200} defaultValue={expense?.description} /></Field>
    </div>
    <Save pending={pending} state={state} label={expense ? "Сохранить расход" : "Добавить расход"} />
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
