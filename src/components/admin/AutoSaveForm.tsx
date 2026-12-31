"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { ActionState } from "@/app/admin/actions";

const delay = 700;
const pendingForms = new Set<() => Promise<boolean>>();
let navigating = false;
let replayingLink = false;

function warnBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = "";
}

function setPending(flush: () => Promise<boolean>, pending: boolean) {
  if (pending) pendingForms.add(flush);
  else pendingForms.delete(flush);
  if (pendingForms.size) {
    window.addEventListener("beforeunload", warnBeforeUnload);
    document.addEventListener("click", saveBeforeNavigation, true);
  } else {
    window.removeEventListener("beforeunload", warnBeforeUnload);
    document.removeEventListener("click", saveBeforeNavigation, true);
  }
}

async function saveBeforeNavigation(event: MouseEvent) {
  if (replayingLink || !pendingForms.size || event.defaultPrevented || event.button !== 0 ||
      event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>("a[href]");
  if (!link || link.hasAttribute("download") || (link.target && link.target !== "_self")) return;
  const target = new URL(link.href);
  if (target.origin !== location.origin ||
      (target.pathname === location.pathname && target.search === location.search)) return;

  event.preventDefault();
  if (navigating) return;
  navigating = true;
  try {
    const results = await Promise.all([...pendingForms].map(flush => flush()));
    if (results.every(Boolean) || window.confirm("Есть несохранённые изменения. Покинуть страницу?")) {
      // Let Next.js handle the original link on the second click.
      replayingLink = true;
      try {
        if (link.isConnected) link.click();
        else location.assign(target.href);
      } finally {
        replayingLink = false;
      }
    }
  } finally {
    navigating = false;
  }
}

type Feedback = { status: "idle" | "pending" | "saving" | "success" | "error"; message?: string };

export function AutoSaveForm({ children, className, statusClassName, revision, save }: {
  children: ReactNode;
  className?: string;
  statusClassName?: string;
  revision?: string;
  save: (data: FormData) => Promise<ActionState>;
}) {
  const form = useRef<HTMLFormElement>(null);
  const retry = useRef<() => Promise<boolean>>(async () => false);
  const schedule = useRef<() => void>(() => {});
  const currentSave = useRef(save);
  // Keep the mounted record revision until this form commits a new one.
  const initialRevision = useRef(revision);
  const [feedback, setFeedback] = useState<Feedback>({ status: "idle" });

  useEffect(() => { currentSave.current = save; }, [save]);
  useEffect(() => {
    const element = form.current;
    if (!element) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let version = initialRevision.current;
    let saved = snapshot(new FormData(element));
    let running: Promise<boolean> | undefined;
    let edit = 0;

    function snapshot(data: FormData) {
      return JSON.stringify([...data.entries()]);
    }

    async function write(): Promise<boolean> {
      while (active && element) {
        const data = new FormData(element);
        const fingerprint = snapshot(data);
        if (fingerprint === saved) {
          setFeedback(previous => previous.status === "success" ? previous : { status: "idle" });
          setPending(flush, false);
          return true;
        }
        const input = element.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
          "input:invalid, select:invalid, textarea:invalid",
        );
        if (input) {
          setFeedback({ status: "error", message: input.validationMessage });
          return false;
        }
        if (version !== undefined) data.set("autoSaveRevision", version);
        const submittedEdit = edit;
        setFeedback({ status: "saving" });
        let result: ActionState;
        try {
          result = await currentSave.current(data);
        } catch {
          result = { status: "error", message: "Не удалось сохранить изменения. Проверьте соединение." };
        }
        if (!active) return false;
        if (result.status === "success") {
          saved = fingerprint;
          version = result.revision ?? version;
          setFeedback({ status: "success", message: result.message ?? "Изменения сохранены." });
        }
        if (submittedEdit !== edit) continue;
        if (result.status !== "success") {
          setFeedback({ status: "error", message: result.message ?? "Не удалось сохранить изменения." });
          return false;
        }
        setPending(flush, false);
        return true;
      }
      return false;
    }

    function flush(): Promise<boolean> {
      clearTimeout(timer);
      running ??= write().finally(() => { running = undefined; });
      return running;
    }

    schedule.current = () => {
      edit++;
      setPending(flush, true);
      setFeedback({ status: "pending" });
      clearTimeout(timer);
      timer = setTimeout(() => void flush(), delay);
    };
    retry.current = flush;

    return () => {
      active = false;
      clearTimeout(timer);
      setPending(flush, false);
    };
  }, []);

  function onChange(event: FormEvent<HTMLFormElement>) {
    if (event.target instanceof HTMLElement && event.target.matches("input, select, textarea")) schedule.current();
  }

  return <form ref={form} onChange={onChange} onSubmit={event => {
    event.preventDefault();
    // Autosave handles edits. An implicit submit from a text input must not bypass the debounce.
  }} className={className}>
    {children}
    <div className={statusClassName}>
      <p role="status" className={`min-h-5 text-sm ${feedback.status === "error" ? "text-danger" : "text-muted"}`}>
        {feedback.message ?? (feedback.status === "saving" ? "Сохраняем…"
          : feedback.status === "pending" ? "Ожидает сохранения…" : "Изменения сохраняются автоматически.")}
      </p>
      {feedback.status === "error" && <button type="button" onClick={() => void retry.current()} className="mt-1 min-h-8 text-sm font-medium text-link underline">
        Повторить
      </button>}
    </div>
  </form>;
}
