"use client";

import { startTransition, useActionState, useState, type FormEvent, type ReactNode } from "react";
import type { SalesActionState } from "@/app/admin/otdel-prodazh/actions";
import { buttonClass } from "@/components/ui/Button";

export type SalesFormAction = (state: SalesActionState, data: FormData) => Promise<SalesActionState>;

export function SalesForm({ action, children, label, secondary = false }: {
  action: SalesFormAction; children?: ReactNode; label: string; secondary?: boolean;
}) {
  const [state, submit, pending] = useActionState(action, {});
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => submit(data));
  }
  return (
    <form onSubmit={onSubmit} className="min-w-0 space-y-3">
      {children}
      <button type="submit" disabled={pending} className={buttonClass(secondary ? "outline" : "primary", "min-h-10 px-4 disabled:opacity-60")}>
        {pending ? "Сохраняем…" : label}
      </button>
      {state.error ? <p className="text-sm text-danger" role="alert">{state.error}</p> : null}
      {state.success ? <p className="text-sm text-ink" role="status">{state.success}</p> : null}
    </form>
  );
}

export function CopySalesText({ text, label = "Скопировать" }: { text: string; label?: string }) {
  const [status, setStatus] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus("Скопировано");
    } catch {
      setStatus("Выделите и скопируйте текст вручную.");
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" onClick={copy} className={buttonClass("outline", "min-h-9 px-3")}>{label}</button>
      <span className="text-xs text-muted" role="status">{status}</span>
    </div>
  );
}
