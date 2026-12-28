"use client";

import { useRouter } from "next/navigation";
import { useActionState, useState, useTransition } from "react";
import { Eye, Send } from "lucide-react";
import { ActionMessage } from "@/components/admin/RequestEditor";
import { buttonClass } from "@/components/ui/Button";
import type { ActionState } from "@/app/admin/actions";
import { renderMailingEmail } from "@/lib/mail-templates";
import { mailingContent, mailingLimits } from "@/lib/mailing/model";
import { startMailing } from "./actions";

const initial: ActionState = { status: "idle" };
const field = "mt-1.5 w-full rounded-lg border border-line-strong bg-white px-3 py-2.5 text-base text-ink";

export function MailingComposer({ id, audience, mailReady }: { id: string; audience: number; mailReady: boolean }) {
  const [state, action, pending] = useActionState(startMailing.bind(null, id, audience), initial);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [preview, setPreview] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const content = mailingContent(subject.trim(), body.trim());

  function hidePreview() {
    setPreview(false);
    setConfirmed(false);
  }

  return <form action={action} className="space-y-4">
    <fieldset disabled={pending} className="space-y-4">
      <label className="block font-medium text-ink">Тема письма
        <input name="subject" className={field} value={subject} required maxLength={mailingLimits.subject}
          onChange={event => { setSubject(event.target.value); hidePreview(); }} />
      </label>
      <label className="block font-medium text-ink">Текст письма
        <textarea name="body" rows={8} className={field} value={body} required maxLength={mailingLimits.body}
          onChange={event => { setBody(event.target.value); hidePreview(); }} />
      </label>
      <button type="button" disabled={!content} className={buttonClass("outline")} onClick={() => setPreview(true)}>
        <Eye size={17} aria-hidden="true" /> Предпросмотр
      </button>
      {preview && content && <section className="space-y-3" aria-label="Предпросмотр письма">
        <iframe title="Фирменное оформление письма" className="h-80 w-full rounded-lg border border-line bg-white"
          sandbox="" srcDoc={renderMailingEmail(content.subject, content.body, "#").html} />
        {mailReady && audience > 0 && <label className="flex items-start gap-3 font-medium text-ink">
          <input name="confirm" type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[var(--color-dark)]"
            checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
          Подтверждаю отправку всем подписчикам ({audience})
        </label>}
      </section>}
    </fieldset>
    {preview && mailReady && audience > 0 && <button type="submit" disabled={!confirmed || pending || !content} className={buttonClass()}>
      <Send size={17} aria-hidden="true" /> {pending ? "Запускаем…" : "Запустить рассылку"}
    </button>}
    <ActionMessage state={state} />
  </form>;
}

export function RefreshMailings() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return <button type="button" className="text-link" disabled={pending} onClick={() => start(() => router.refresh())}>
    {pending ? "Обновляем…" : "Обновить"}
  </button>;
}
