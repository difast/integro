"use client";

import { useActionState } from "react";
import Link from "next/link";
import { AutoSaveForm } from "@/components/admin/AutoSaveForm";
import { buttonClass } from "@/components/ui/Button";
import { contractorFields, contractorGroups, type Contractor } from "@/lib/contractors/fields";
import { archiveContractorAction, saveContractorAction } from "./actions";

const fieldClass = "mt-1 block w-full min-w-0 rounded-[var(--radius-control)] border border-line-strong bg-white px-3 py-2 text-sm text-ink";
const button = "min-h-9 px-3 py-1.5 text-sm";

export function ContractorForm({ id, contractor, cancel }: { id: string; contractor: Contractor | null; cancel: string }) {
  const [state, action, pending] = useActionState(saveContractorAction.bind(null, id, contractor?.version ?? null), {});
  const fields = (
    <fieldset disabled={pending} className="min-w-0 space-y-3">
      {contractorGroups.map((group) => (
        <section key={group.label} className="crm-panel p-3 sm:p-4">
          <h2 className="font-semibold text-ink">{group.label}</h2>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            {group.fields.map((key) => {
              const { label, limit } = contractorFields[key];
              const value = state.values?.[key] ?? contractor?.[key] ?? "";
              return (
                <label key={key} className={`min-w-0 text-sm font-medium text-ink ${key === "notes" ? "sm:col-span-2" : ""}`}>
                  {label}{key === "name" ? " *" : ""}
                  {limit > 200 ? (
                    <textarea name={key} className={`${fieldClass} resize-y`} rows={3} defaultValue={value} maxLength={limit} />
                  ) : (
                    <input name={key} className={fieldClass} type={key === "email" ? "email" : key === "phone" ? "tel" : "text"} required={key === "name"} defaultValue={value} maxLength={limit} />
                  )}
                </label>
              );
            })}
          </div>
        </section>
      ))}
    </fieldset>
  );
  if (contractor) return <AutoSaveForm className="space-y-3" revision={String(contractor.version)}
    save={async data => {
      const result = await saveContractorAction(id, contractor.version, {}, data);
      return result.error ? { status: "error", message: result.error } : { status: "success", revision: result.revision };
    }}>
    {fields}
    <Link href={cancel} className={buttonClass("outline", button)}>К карточке исполнителя</Link>
  </AutoSaveForm>;

  return (
    <form action={action} className="space-y-3">
      {state.error ? <p role="alert" className="crm-panel border-l-[3px] border-danger p-3 text-sm text-danger">{state.error}</p> : null}
      {fields}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={pending} className={buttonClass("primary", button)}>{pending ? "Сохраняем…" : "Добавить исполнителя"}</button>
        <Link href={cancel} className={buttonClass("outline", button)}>Отмена</Link>
      </div>
    </form>
  );
}

export function ContractorArchive({ contractor }: { contractor: Contractor }) {
  const [state, action, pending] = useActionState(
    archiveContractorAction.bind(null, contractor.id, contractor.version, !contractor.archived), {},
  );
  return (
    <form action={action} className="space-y-1">
      <button type="submit" disabled={pending} className={buttonClass("outline", button)}>
        {pending ? "Сохраняем…" : contractor.archived ? "Вернуть из архива" : "В архив"}
      </button>
      {state.error ? <p role="alert" className="text-sm text-danger">{state.error}</p> : null}
    </form>
  );
}
