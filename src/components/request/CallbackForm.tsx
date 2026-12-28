"use client";

import Link from "next/link";
import { CheckCircle2, Loader2, PhoneCall } from "lucide-react";
import { legalDocuments } from "@/config/legal";
import { limits } from "@/lib/request-form";
import { buttonClass } from "@/components/ui/Button";
import { useRequestForm } from "./useRequestForm";

export function CallbackForm() {
  const prefix = "callback-";
  const { submit, handleSubmit, pending, checking, errors, values, errorProps, formRef, statusRef, fieldsKey, success, state, errorMessage } =
    useRequestForm({ idPrefix: prefix, callback: true });

  return <form ref={formRef} action={submit} onSubmit={handleSubmit} noValidate
    className="ym-hide-content min-w-0" aria-label="Заказать звонок" aria-describedby="callback-status">
    <div id="callback-status" tabIndex={-1} ref={statusRef} aria-live="polite" className="outline-none">
      {success ? (
        <p className="flex items-start gap-3 rounded-[var(--radius-card)] bg-white p-4 font-medium text-ink">
          <CheckCircle2 aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
          {state.message}
        </p>
      ) : errorMessage && !Object.keys(errors).length ? (
        <p role="alert" className="mb-3 text-sm text-danger">{errorMessage}</p>
      ) : null}
    </div>
    {!success && <fieldset key={fieldsKey} disabled={pending} className="min-w-0 space-y-3">
      <legend className="sr-only">Контакт для обратного звонка</legend>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1">
          <label htmlFor="callback-phone" className="block text-sm font-medium text-ink">Телефон</label>
          <input id="callback-phone" name="phone" type="tel" inputMode="tel" autoComplete="tel"
            maxLength={limits.phone} placeholder="+7" required defaultValue={values.phone}
            className="mt-1.5 block min-h-12 w-full rounded-[var(--radius-control)] border border-line-strong bg-white px-3 text-base text-ink focus-visible:outline-2 focus-visible:outline-dark"
            {...errorProps("phone")} />
        </div>
        <button type="submit" disabled={pending} className={buttonClass("primary", "shrink-0 px-5")}>
          {pending ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : <PhoneCall aria-hidden="true" className="size-4" />}
          {checking ? "Пройдите проверку" : pending ? "Отправляем…" : "Перезвоните мне"}
        </button>
      </div>
      {errors.phone && <p id="callback-phone-error" className="text-sm font-medium text-danger">{errors.phone}</p>}
      <div className="flex items-start gap-2.5">
        <input id="callback-consent" name="consent" type="checkbox" required
          className="mt-0.5 size-5 shrink-0 accent-[var(--color-dark)]" {...errorProps("consent")} />
        <div className="text-sm leading-snug text-ink">
          <label htmlFor="callback-consent">Даю согласие на обработку персональных данных.</label>{" "}
          <Link href={legalDocuments.consent.href} target="_blank" className="text-link">Текст согласия</Link>
        </div>
      </div>
      {errors.consent && <p id="callback-consent-error" className="text-sm font-medium text-danger">{errors.consent}</p>}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label htmlFor="callback-website">Не заполняйте это поле</label>
        <input id="callback-website" name="website" type="text" tabIndex={-1} autoComplete="off" />
      </div>
    </fieldset>}
  </form>;
}
