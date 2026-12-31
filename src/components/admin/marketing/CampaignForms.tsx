"use client";

import { useActionState, useState, type ReactNode } from "react";
import { services } from "@/config/services";
import { deleteMarketingAction, saveBudgetAction, saveCampaignAction, saveExpenseAction, saveRequestCampaignAction, type MarketingDeletion } from "@/app/admin/marketing/campaign-actions";
import { adExpenseKinds, adPlatforms, adStatuses, contactTypes, type AdExpense, type AdExpenseKind, type AdPlatform, type Campaign, type ContactType } from "@/lib/marketing/campaigns";
import { AutoSaveForm } from "@/components/admin/AutoSaveForm";
import { ActionMessage } from "@/components/admin/RequestEditor";
import { buttonClass } from "@/components/ui/Button";
import { marketingButtonMotion } from "./styles";
import type { ActionState } from "@/app/admin/actions";

const initial: ActionState = { status: "idle" };
const input = "mt-1.5 block min-h-12 w-full min-w-0 rounded-[var(--radius-control)] border border-line-strong bg-white px-3 py-2.5 text-base text-ink focus:border-dark";
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block min-w-0 text-base font-medium text-ink">{label}{children}</label>;
}
function Save({ pending, state, label }: { pending: boolean; state: ActionState; label: string }) {
  return <div className="flex flex-wrap items-center gap-2">
    <button disabled={pending} className={buttonClass("primary", `px-4 text-base ${marketingButtonMotion}`)}>{pending ? "Сохраняем…" : label}</button>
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
    <button type="submit" disabled={pending} className={`min-h-11 rounded-lg border border-line px-3 text-base font-medium text-danger hover:bg-mist disabled:opacity-50 ${marketingButtonMotion}`}>
      {pending ? "Удаляем…" : label}
    </button>
    {state.status === "error" && <ActionMessage state={state} />}
  </form>;
}

export function CampaignForm({ id, campaign, today }: { id: string; campaign?: Campaign; today: string }) {
  const [state, action, pending] = useActionState(saveCampaignAction.bind(null,id,campaign?.revision ?? null),initial);
  const [platform, setPlatform] = useState<AdPlatform>(campaign?.platform ?? "avito");
  const layout = "mt-4 space-y-4";
  const fields = <>
    <fieldset disabled={pending} className="grid min-w-0 gap-4 sm:grid-cols-2">
      <Field label="Площадка">{campaign ?
        <><input type="hidden" name="platform" value={campaign.platform} /><span className="mt-1 block py-2">{adPlatforms[campaign.platform]}</span></> :
        <select className={input} name="platform" value={platform} onChange={event => setPlatform(event.target.value as AdPlatform)}>{Object.entries(adPlatforms).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select>}
      </Field>
      <Field label="Название кампании"><input className={input} name="title" required maxLength={100}
        placeholder={platform === "avito" ? "Например, Авито — основной профиль" : "Например, экспертиза после залива"} defaultValue={campaign?.title} /></Field>
      {!campaign && platform === "avito" && <p className="rounded-lg border border-[#c8ddd7] bg-white/80 p-3 text-ink sm:col-span-2">
        Для подписки и объявлений достаточно одной кампании. После сохранения можно записать каждый платёж отдельно.
      </p>}
      <Field label="Дата начала"><input className={input} name="starts" type="date" required defaultValue={campaign?.starts_on ?? today} /></Field>
      <Field label="Статус"><select className={input} name="status" defaultValue={campaign?.status ?? "planned"}>
        {Object.entries(adStatuses).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></Field>
    </fieldset>
    <details className="border-t border-line pt-2" open={campaign ? true : undefined}>
      <summary className={`cursor-pointer rounded-lg px-2 py-2 font-medium hover:bg-white/70 ${marketingButtonMotion}`}>Дополнительные параметры</summary>
      <div className="mt-2 grid gap-4 sm:grid-cols-2">
        <Field label="Услуга и страница сайта"><select className={input} name="service" defaultValue={campaign?.service ?? ""}>
          <option value="">Все услуги · главная</option>{services.map(service => <option key={service.slug} value={service.slug}>{service.title}</option>)}</select></Field>
        <Field label="Дата окончания"><input className={input} name="ends" type="date" defaultValue={campaign?.ends_on ?? ""} /></Field>
        <Field label="Аккаунт или место размещения"><input className={input} name="placement" maxLength={160} defaultValue={campaign?.placement ?? ""} /></Field>
        <Field label="Ссылка на объявление или пост"><input className={input} name="publication" type="url" maxLength={1500} defaultValue={campaign?.publication_url ?? ""} /></Field>
        <Field label="Дата публикации"><input className={input} name="published" type="date" defaultValue={campaign?.published_on ?? ""} /></Field>
      </div>
    </details>
  </>;
  if (campaign) return <AutoSaveForm key={campaign.id} className={layout} revision={String(campaign.revision)}
    save={data => saveCampaignAction(id, campaign.revision, initial, data)}>{fields}</AutoSaveForm>;

  return <form action={action} className={layout}>
    {fields}
    <Save pending={pending} state={state} label="Добавить кампанию" />
  </form>;
}

export function BudgetForm({ campaign, month, amount }: { campaign: string; month: string; amount: number | null }) {
  const [previousAmount, setPreviousAmount] = useState(amount);
  const [deletions, setDeletions] = useState(0);
  if (previousAmount !== amount) {
    setPreviousAmount(amount);
    // Reset the field on explicit deletion without remounting during ordinary saves.
    if (amount === null) setDeletions(deletions + 1);
  }
  return <AutoSaveForm key={deletions} className="space-y-3" save={data => {
    if (!String(data.get("planned") ?? "").trim()) {
      return Promise.resolve({ status: "error", message: "Укажите сумму. План можно удалить отдельной кнопкой." });
    }
    return saveBudgetAction(campaign, month, initial, data);
  }}>
    <Field label="План на выбранный месяц, ₽"><input className={input} inputMode="decimal" name="planned" defaultValue={amount ?? ""} /></Field>
  </AutoSaveForm>;
}

export function ExpenseForm({ id, campaigns, month, today, expense, platform, selectedCampaign, selectedKind }: {
  id: string; campaigns?: Pick<Campaign, "id" | "title" | "platform">[]; month: string; today: string; expense?: AdExpense;
  platform?: AdPlatform; selectedCampaign?: string; selectedKind?: AdExpenseKind;
}) {
  const [amount, setAmount] = useState(expense?.amount ?? "");
  const [description, setDescription] = useState(expense?.description ?? "");
  const [paidOn, setPaidOn] = useState(expense?.paid_on ?? (today.startsWith(month) ? today : ""));
  const [placementMonth, setPlacementMonth] = useState(expense && expense.month !== expense.paid_on.slice(0, 7) ? expense.month : "");
  const [campaign, setCampaign] = useState(selectedCampaign ?? (campaigns?.length === 1 ? campaigns[0]?.id ?? "" : ""));
  const [kind, setKind] = useState<string>(expense?.kind ?? selectedKind ?? "");
  const isAvito = (platform ?? campaigns?.find(item => item.id === campaign)?.platform) === "avito";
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
        <Field label="Кампания"><select className={input} name="campaign" required value={campaign} onChange={event => {
          setCampaign(event.target.value);
          setKind("");
        }}>
          <option value="">Выберите кампанию</option>
          {campaigns.map(item => <option key={item.id} value={item.id}>{item.title} · {adPlatforms[item.platform]}</option>)}
        </select></Field>
      </div>}
      {isAvito && <div className="sm:col-span-2">
        <Field label="Вид оплаты"><select className={input} name="kind" required value={kind} onChange={event => setKind(event.target.value)}>
          <option value="">Выберите вид оплаты</option>
          <option value="avito_subscription">{adExpenseKinds.avito_subscription}</option>
          <option value="avito_listing">{adExpenseKinds.avito_listing}</option>
          {expense?.kind === "other" && <option value="other">{adExpenseKinds.other}</option>}
        </select></Field>
      </div>}
      <Field label="Сумма, ₽"><input className={input} name="amount" inputMode="decimal" maxLength={24} required value={amount} onChange={event => setAmount(event.target.value)} /></Field>
      <Field label="Дата оплаты"><input className={input} name="paidOn" type="date" max={today} required value={paidOn} onChange={event => setPaidOn(event.target.value)} /></Field>
      <details className="sm:col-span-2" open={expense?.description || (expense && expense.month !== expense.paid_on.slice(0, 7)) ? true : undefined}>
        <summary className={`cursor-pointer rounded-lg px-2 py-2 font-medium hover:bg-white/70 ${marketingButtonMotion}`}>Месяц размещения и примечание</summary>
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
  const [choice, setChoice] = useState(selected);
  return <AutoSaveForm save={data => saveRequestCampaignAction(request, initial, data)} className="mt-3 space-y-3">
    <Field label="Источник заявки"><select className={input} name="campaign" value={choice} onChange={event => setChoice(event.target.value)}>
      <option value="auto">Определять по UTM</option><option value="exclude">Источник не подтверждён</option>
      {campaigns.map(campaign => <option key={campaign.id} value={campaign.id}>{adPlatforms[campaign.platform]} · {campaign.title}</option>)}
    </select></Field>
    {choice !== "auto" && choice !== "exclude" && <Field label="Тип контакта">
      <select name="contact" className={input} defaultValue={contact ?? "other"}>
        {Object.entries(contactTypes).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </Field>}
  </AutoSaveForm>;
}
