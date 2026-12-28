"use client";

import { useActionState, useState } from "react";
import { Check, Copy } from "lucide-react";
import { services } from "@/config/services";
import { shortLinkPath } from "@/lib/marketing/links";
import { createLinkAction, toggleLinkAction } from "@/app/admin/marketing/actions";
import type { ActionState } from "@/app/admin/actions";
import { ActionMessage } from "@/components/admin/RequestEditor";

import { marketingButtonMotion } from "./marketing/styles";

const initial: ActionState = { status: "idle" };
const control =
  "mt-1.5 block min-h-12 w-full min-w-0 rounded-[var(--radius-control)] border border-line-strong bg-white px-3 py-2 text-base text-ink focus:border-dark focus:outline-none";
const buttonDark =
  `inline-flex min-h-12 items-center justify-center rounded-[var(--radius-control)] bg-dark px-4 text-base font-medium text-white hover:bg-ink disabled:opacity-50 ${marketingButtonMotion}`;

/** Копирование короткой ссылки в буфер обмена. */
export function CopyLinkButton({ url, label, buttonText = "Скопировать" }: { url: string; label: string; buttonText?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  return (
    <button
      type="button"
      onClick={copy}
      aria-label={`Скопировать ссылку: ${label}`}
      className={`inline-flex min-h-11 items-center gap-1.5 rounded-[var(--radius-control)] border border-line-strong bg-white px-3 text-base font-medium text-ink hover:border-dark ${marketingButtonMotion}`}
    >
      {copied ? <Check aria-hidden="true" className="h-4 w-4" /> : <Copy aria-hidden="true" className="h-4 w-4" />}
      <span aria-live="polite">{copied ? "Скопировано" : buttonText}</span>
    </button>
  );
}

/** Включение и отключение ссылки. Отключённая ведёт на главную и переходы не считает; статистика сохраняется. */
export function ToggleLinkForm({ id, active, title }: { id: number; active: boolean; title: string }) {
  const [state, action, pending] = useActionState(toggleLinkAction, initial);
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="active" value={active ? "false" : "true"} />
      <button
        type="submit"
        disabled={pending}
        aria-label={`${active ? "Отключить" : "Включить"} ссылку: ${title}`}
        className={`inline-flex min-h-11 items-center rounded-[var(--radius-control)] border border-line-strong bg-white px-3 text-base font-medium text-ink hover:border-dark disabled:opacity-50 ${marketingButtonMotion}`}
      >
        {active ? "Отключить" : "Включить"}
      </button>
      {state.status === "error" ? <ActionMessage state={state} /> : null}
    </form>
  );
}

/** Новая ссылка: название, чья, площадка (utm_source), страница сайта. */
export function CreateLinkForm() {
  const [state, action, pending] = useActionState(createLinkAction, initial);
  const [slug, setSlug] = useState("");
  return (
    <form action={action} onReset={() => setSlug("")} className="grid gap-4 sm:grid-cols-2">
      <label className="text-base font-medium text-ink sm:col-span-2">
        Название
        <input name="title" required maxLength={100} placeholder="Например, пост о проверке смет" className={control} />
      </label>
      <label className="text-base font-medium text-ink">
        Площадка
        <input name="utmSource" required maxLength={40} placeholder="Например, telegram" className={control} />
      </label>
      <label className="text-base font-medium text-ink">
        Страница назначения
        <input name="targetPath" maxLength={200} defaultValue="/" list="marketing-target-paths" className={control} />
      </label>
      <datalist id="marketing-target-paths">
        <option value="/">Главная</option>
        <option value="/uslugi">Каталог услуг</option>
        <option value="/kontakty">Контакты</option>
        {services.map(item => <option key={item.slug} value={`/uslugi/${item.slug}`}>{item.title}</option>)}
      </datalist>
      <label className="text-base font-medium text-ink sm:col-span-2">
        Короткое имя ссылки
        <input name="slug" required maxLength={40} pattern="[a-z0-9][a-z0-9\-]{1,39}" placeholder="smeta-post"
          value={slug} onChange={event => setSlug(event.target.value.toLowerCase())} className={control} />
        <span className="mt-1 block break-all font-normal text-muted">Короткий адрес: {shortLinkPath(slug || "…")}</span>
      </label>
      <details className="border-t border-[#c8ddd7] pt-2 sm:col-span-2">
        <summary className="cursor-pointer py-2 font-medium text-ink">Ответственный и метка кампании</summary>
        <div className="mt-2 grid gap-4 sm:grid-cols-2">
          <label className="text-base font-medium text-ink">
            Чья ссылка
            <input name="ownerLabel" maxLength={100} className={control} />
          </label>
          <label className="text-base font-medium text-ink">
            Метка кампании
            <input name="utmCampaign" maxLength={40} placeholder="vesna-2027" className={control} />
          </label>
        </div>
      </details>
      <input type="hidden" name="utmMedium" value="social" />
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <button type="submit" disabled={pending} className={buttonDark}>
          Добавить ссылку
        </button>
        <ActionMessage state={state} />
      </div>
    </form>
  );
}
