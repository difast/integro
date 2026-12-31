"use client";

import { useActionState, useState } from "react";
import { AlertCircle, CheckCircle2, Loader2, Trash2 } from "lucide-react";
import { removeRequest, type ActionState } from "@/app/admin/actions";

const initial: ActionState = { status: "idle" };

export function ActionMessage({ state }: { state: ActionState }) {
  if (state.status === "idle" || !state.message) return null;
  const ok = state.status === "success";
  return (
    <p
      role={ok ? "status" : "alert"}
      className={`flex gap-2 rounded-[var(--radius-control)] border-l-[3px] bg-mist px-4 py-3 text-[0.9375rem] font-medium text-ink ${ok ? "border-dark" : "border-danger"}`}
    >
      {ok ? (
        <CheckCircle2 aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
      ) : (
        <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
      )}
      {state.message}
    </p>
  );
}

export function DeleteRequest({ id }: { id: string }) {
  const [confirming, setConfirming] = useState(false);
  const [state, action, pending] = useActionState(removeRequest, initial);

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="inline-flex min-h-10 items-center gap-2 rounded-[var(--radius-control)] border border-line-strong px-4 text-[0.875rem] font-medium text-danger transition-colors hover:border-danger"
      >
        <Trash2 aria-hidden="true" className="h-4 w-4" />
        Удалить заявку
      </button>
    );
  }

  return (
    <form action={action} className="space-y-3 rounded-[var(--radius-control)] border border-danger/40 p-4">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="confirm" value="yes" />
      <p className="text-[0.9375rem] font-medium text-ink">Удалить заявку без возможности восстановления?</p>
      <ActionMessage state={state} />
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={pending}
          className="inline-flex min-h-10 items-center gap-2 rounded-[var(--radius-control)] bg-danger px-4 text-[0.875rem] font-medium text-white disabled:opacity-50"
        >
          {pending ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Trash2 aria-hidden="true" className="h-4 w-4" />}
          Да, удалить
        </button>
        <button
          type="button"
          onClick={() => setConfirming(false)}
          className="inline-flex min-h-10 items-center rounded-[var(--radius-control)] border border-line-strong px-4 text-[0.875rem] font-medium text-ink"
        >
          Отмена
        </button>
      </div>
    </form>
  );
}
