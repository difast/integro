"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { buttonClass } from "@/components/ui/Button";
import { Field, salesControl } from "./Fields";

export function SalesDocumentUpload({ requestId }: { requestId: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = new FormData(form).get("file");
    if (!(file instanceof File) || !file.size || file.size > 5 * 1024 * 1024) {
      setFeedback({ok:false,message:"Выберите PDF размером до 5 МБ."});
      return;
    }
    setPending(true);
    setFeedback(null);
    try {
      const response = await fetch("/api/admin/sales-documents/" + requestId, {
        method:"POST", body:file, headers:{"Content-Type":"application/pdf","X-Document-Name":encodeURIComponent(file.name)},
      });
      const result = await response.json() as { message: string };
      setFeedback({ok:response.ok,message:result.message});
      if (response.ok) { form.reset(); router.refresh(); }
    } catch {
      setFeedback({ok:false,message:"Документ не сохранён. Повторите попытку."});
    } finally { setPending(false); }
  }
  return (
    <form onSubmit={submit} className="space-y-2">
      <Field label="PDF для сделки"><input className={salesControl} type="file" accept=".pdf,application/pdf" name="file" required /></Field>
      <button type="submit" className={buttonClass("outline", "min-h-9 px-3")} disabled={pending}>{pending ? "Загружаем…" : "Загрузить PDF"}</button>
      {feedback ? <p role={feedback.ok ? "status" : "alert"} className={feedback.ok ? "text-sm" : "text-sm text-danger"}>{feedback.message}</p> : null}
    </form>
  );
}
