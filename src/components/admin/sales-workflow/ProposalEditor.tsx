"use client";

import { useState } from "react";
import type { SalesFormAction } from "./Controls";
import { CopySalesText, SalesForm } from "./Controls";
import { Field, salesControl } from "./Fields";

type Template = { id: string; title: string; text: string; variables: string[] };

export function ProposalEditor({ templates, preset, requestFields, previous, action }: {
  templates: Template[]; preset: Record<string, string>; requestFields: Record<string, string>; previous?: { template: string; fields: Record<string, string> }; action: SalesFormAction;
}) {
  const [key, setKey] = useState(previous?.template ?? templates[0]?.id ?? "");
  const [values, setValues] = useState<Record<string, Record<string, string>>>({});
  const template = templates.find(t => t.id === key);
  if (!template) return null;
  const fields = values[key] ?? {
    ...preset,
    ...(previous?.template === key ? previous.fields : {}),
    ...requestFields,
  };
  const draft = template.text.replace(/\[([^\[\]\n]+)\]/g, (placeholder, name: string) => fields[name]?.trim() || placeholder);
  return (
    <>
      <Field label="Шаблон КП">
        <select className={salesControl} value={key} onChange={event => setKey(event.target.value)}>
          {templates.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}
        </select>
      </Field>
      <SalesForm action={action} label="Сохранить новую версию">
        <input type="hidden" name="template" value={template.id} />
        <div className="grid gap-3 md:grid-cols-2">
          {template.variables.map((name, i) => (
            <Field key={name} label={name.charAt(0).toUpperCase() + name.slice(1)}>
              <textarea name={"variable" + i} rows={2} maxLength={1500} className={salesControl}
                value={fields[name] ?? ""} onChange={(event) => {
                  const value = event.target.value;
                  setValues(all => ({ ...all, [key]: { ...fields, [name]: value } }));
                }} />
            </Field>
          ))}
        </div>
        <details open className="rounded-[var(--radius-card)] bg-mist p-4">
          <summary className="cursor-pointer text-sm font-semibold">Предпросмотр КП</summary>
          <pre className="mt-3 whitespace-pre-wrap wrap-anywhere font-sans text-sm">{draft}</pre>
        </details>
        <p className="text-sm text-muted">Версию с незаполненными переменными можно хранить как черновик.</p>
      </SalesForm>
      <CopySalesText text={draft} label="Скопировать предпросмотр" />
    </>
  );
}
