"use client";

import { useActionState } from "react";
import { saveDocumentAction } from "@/app/admin/dokumenty/actions";
import type { ActionState } from "@/app/admin/actions";
import type { DocumentLink } from "@/lib/admin/document-links";
import { buttonClass } from "@/components/ui/Button";
import { AutoSaveForm } from "@/components/admin/AutoSaveForm";
import { ActionMessage } from "@/components/admin/RequestEditor";

const initialState: ActionState = { status: "idle" };
const control = "mt-1 block w-full min-w-0 rounded-[var(--radius-control)] border border-line-strong bg-white px-3 py-2 text-sm font-normal text-ink";

export function DocumentLinkForm({ document }: { document?: DocumentLink }) {
  const [state, action, pending] = useActionState(saveDocumentAction.bind(null, document?.id ?? ""), initialState);
  const fields = <>
      <label className="block text-sm font-medium text-ink">
        Название
        <input name="title" required maxLength={120} defaultValue={document?.title} className={control} />
      </label>
      <label className="block text-sm font-medium text-ink">
        Ссылка на файл Яндекс Диска
        <input name="url" type="url" required maxLength={2048} defaultValue={document?.url ?? ""} placeholder="https://disk.yandex.ru/…" className={control} />
      </label>
  </>;
  if (document) return <AutoSaveForm key={document.id} className="space-y-3"
    save={data => saveDocumentAction(document.id, initialState, data)}>{fields}</AutoSaveForm>;

  return (
    <form action={action} className="space-y-3">
      {fields}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={buttonClass("primary")}>
          {pending ? "Сохраняем…" : "Добавить документ"}
        </button>
        <ActionMessage state={state} />
      </div>
    </form>
  );
}
