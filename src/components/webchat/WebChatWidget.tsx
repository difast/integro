"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AlertCircle, ArrowDown, Check, Clock, Loader2, RotateCw, Send, X } from "lucide-react";
import { WebChatLauncher } from "./WebChatLauncher";
import { webLeadConfirm, webLeadReview } from "@/lib/webchat/lead";
import { requestCaptchaToken } from "@/components/request/smartCaptcha";

/**
 * Онлайн-чат на сайте. Сервер сообщает, отвечает ли «Анастасия» автоматически.
 *
 * Связь с сервером — опрос (polling): каждые 3 с при открытом чате, каждые 25 с при закрытом (для счётчика
 * непрочитанных), пауза в скрытой вкладке, при ошибках — растущий интервал. После восстановления связи
 * пропущенные сообщения приходят по курсору (after/since); дубли отбрасываются по id.
 */

type ServerMessage = { id: string; from: "visitor" | "consultant"; text: string; createdAt: string };
type LocalMessage = ServerMessage & { localKey?: string; state?: "sending" | "failed"; consent?: boolean };
type Updates = {
  dialog: boolean;
  automated?: boolean;
  canSubmit?: boolean;
  messages?: ServerMessage[];
  hasMore?: boolean;
  serverTime?: string;
  typing?: boolean;
  status?: "open" | "closed";
  unread?: number;
};

const OPEN_INTERVAL = 3_000;
const CLOSED_INTERVAL = 25_000;
const AUTO_OPEN_DELAY = 5_000;
const AUTO_CLOSE_DELAY = 5_000;
const MAX_BACKOFF = 30_000;
const MAX_LENGTH = 2000;
const DRAFT_KEY = "integro-webchat-draft";
const OPENED_KEY = "integro-webchat-opened";
const GREETING =
  "Здравствуйте! Меня зовут Анастасия, я онлайн-консультант компании «Интегро». Помогу сориентироваться по судебной экспертизе и экспертным исследованиям. Расскажите, пожалуйста, какой у вас вопрос.";
const AUTO_GREETING =
  "Здравствуйте! Я Анастасия, виртуальный консультант «Интегро». С какой задачей вы обратились и какой результат хотите получить? Помогу подобрать услугу и при необходимости оформлю заявку прямо в чате.";

function renderConsultantLinks(text: string, follow: () => void) {
  const parts = text.split(/(?:^|(?<=\n))\[([^\]\n]+)\](\((?:\/uslugi(?:\/[a-z-]+)?|\/kontakty|\/poryadok-raboty#voprosy|\/kakoy-dokument-nuzhen)\))(?=\n|$)/g);
  return parts.map((part, index) => {
    if (index % 3 === 1) {
      return <Link key={index} href={parts[index + 1]!.slice(1, -1)} onClick={follow} className="text-link">{part}</Link>;
    }
    return index % 3 === 0 ? part : null;
  });
}

const timeFormat = new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" });
const dateTimeFormat = new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" });
function formatTime(iso: string): string {
  const date = new Date(iso);
  return date.toDateString() === new Date().toDateString() ? timeFormat.format(date) : dateTimeFormat.format(date);
}

function merge(list: LocalMessage[], incoming: ServerMessage[]): LocalMessage[] {
  if (!incoming.length) return list;
  const byId = new Map(list.filter((m) => !m.localKey || m.state !== "sending").map((m) => [m.id, m]));
  for (const m of incoming) byId.set(m.id, { ...byId.get(m.id), ...m, state: undefined });
  // Отправляемые и неотправленные сообщения посетителя — в конце, пока сервер их не подтвердил.
  const pending = list.filter((m) => m.state && !incoming.some((i) => i.id === m.id));
  const confirmed = [...byId.values()].filter((m) => !m.state).sort((a, b) => Number(a.id) - Number(b.id));
  return [...confirmed, ...pending];
}

async function postJson(url: string, body: unknown): Promise<Response> {
  return fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin" });
}

export function WebChatWidget({ workingHours, policyHref, launcherVisible, initiallyOpen }: {
  workingHours: string | null;
  policyHref: string;
  launcherVisible: boolean;
  initiallyOpen: boolean;
}) {
  const pathname = usePathname();
  const isAdmin = pathname?.startsWith("/admin");
  const [mode, setMode] = useState<"closed" | "preview" | "active">(initiallyOpen ? "active" : "closed");
  const open = mode !== "closed";
  const [hasDialog, setHasDialog] = useState<boolean | null>(null);
  const [automated, setAutomated] = useState(false);
  const [canSubmit, setCanSubmit] = useState(false);
  const [messages, setMessages] = useState<LocalMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [typing, setTyping] = useState(false);
  const [dialogStatus, setDialogStatus] = useState<"open" | "closed">("open");
  const [unread, setUnread] = useState(0);
  const [offline, setOffline] = useState(false);
  const [text, setText] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const captchaRef = useRef<HTMLDivElement>(null);
  const captchaAttempt = useRef<AbortController | null>(null);
  useEffect(() => () => captchaAttempt.current?.abort(), []);
  const [loading, setLoading] = useState(initiallyOpen);
  const [newBelow, setNewBelow] = useState(false);
  const showConsentNotice = hasDialog !== true;
  const confirmationId = automated && canSubmit && messages.findLast(
    (message) => message.from === "consultant" && message.text.includes(webLeadReview),
  )?.id;
  const sendingMessage = messages.some((message) => message.state === "sending");

  const cursor = useRef<{ after: string | null; since: string | null }>({ after: null, since: null });
  const loaded = useRef(false);
  const failures = useRef(0);
  const timer = useRef<number | null>(null);
  const openRef = useRef(open);
  const openedThisVisit = useRef(initiallyOpen);
  const focusOnOpen = useRef(initiallyOpen);
  const sending = useRef(false);
  const queue = useRef<LocalMessage[]>([]);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);

  const openChat = useCallback((manual: boolean) => {
    openedThisVisit.current = true;
    focusOnOpen.current = manual;
    try {
      sessionStorage.setItem(OPENED_KEY, "1");
    } catch {
      // Без доступа к хранилищу флаг всё равно действует до ухода со страницы.
    }
    setMode(manual ? "active" : "preview");
    setUnread(0);
    setLoading(!loaded.current);
  }, []);

  useEffect(() => {
    if (!automated || isAdmin || openedThisVisit.current) return;
    try {
      if (sessionStorage.getItem(OPENED_KEY)) return;
    } catch {
      // Хранилище недоступно, используем флаг до ухода со страницы.
    }
    const autoOpen = window.setTimeout(() => {
      if (!openedThisVisit.current) openChat(false);
    }, Math.max(0, AUTO_OPEN_DELAY - performance.now()));
    return () => window.clearTimeout(autoOpen);
  }, [automated, isAdmin, openChat]);

  useEffect(() => {
    if (mode !== "preview") return;
    const autoClose = window.setTimeout(() => {
      setMode((current) => current === "preview" ? "closed" : current);
    }, AUTO_CLOSE_DELAY);
    return () => window.clearTimeout(autoClose);
  }, [mode]);

  function keepChatOpen() {
    setMode((current) => current === "preview" ? "active" : current);
  }

  const hasDialogRef = useRef(hasDialog);
  useEffect(() => {
    openRef.current = open;
    hasDialogRef.current = hasDialog;
  }, [open, hasDialog]);

  useEffect(() => {
    try {
      if (initiallyOpen) sessionStorage.setItem(OPENED_KEY, "1");
      const draft = sessionStorage.getItem(DRAFT_KEY);
      // Восстановление черновика возможно только после монтирования.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (draft) setText(draft.slice(0, MAX_LENGTH));
    } catch {
      // хранилище недоступно
    }
  }, [initiallyOpen]);

  const scrollToBottom = useCallback((smooth = false) => {
    const el = listRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
    setNewBelow(false);
  }, []);

  const apply = useCallback(
    (data: Updates, mode: "replace" | "append" | "prepend") => {
      setHasDialog(data.dialog);
      setAutomated(Boolean(data.automated));
      if (!data.dialog) return;
      const incoming = data.messages ?? [];
      if (mode === "prepend") {
        setMessages((list) => [...incoming.filter((m) => !list.some((x) => x.id === m.id)), ...list]);
        setHasMore(Boolean(data.hasMore));
        return;
      }
      setCanSubmit(Boolean(data.canSubmit));
      if (mode === "replace") setHasMore(Boolean(data.hasMore));
      setMessages((list) => merge(mode === "replace" ? list.filter((m) => m.state) : list, incoming));
      const last = incoming.at(-1);
      if (last && (!cursor.current.after || Number(last.id) > Number(cursor.current.after))) cursor.current.after = last.id;
      if (data.serverTime) cursor.current.since = data.serverTime;
      setTyping(Boolean(data.typing));
      setDialogStatus(data.status ?? "open");
      setUnread(openRef.current ? 0 : (data.unread ?? 0));
      if (incoming.length && openRef.current) {
        if (atBottom.current) requestAnimationFrame(() => scrollToBottom(true));
        else if (incoming.some((m) => m.from === "consultant")) setNewBelow(true);
      }
    },
    [scrollToBottom],
  );

  const poll = useCallback(async () => {
    const c = cursor.current;
    const url = loaded.current && c.after ? `/api/webchat?after=${c.after}${c.since ? `&since=${encodeURIComponent(c.since)}` : ""}` : "/api/webchat";
    try {
      const response = await fetch(url, { cache: "no-store", credentials: "same-origin" });
      if (!response.ok) throw new Error(String(response.status));
      const data = (await response.json()) as Updates;
      apply(data, loaded.current ? "append" : "replace");
      loaded.current = true;
      failures.current = 0;
      setOffline(false);
      if (openRef.current && data.dialog && (data.unread ?? 0) > 0) void postJson("/api/webchat/read", {}).catch(() => undefined);
    } catch {
      failures.current += 1;
      if (failures.current >= 2) setOffline(true);
    }
  }, [apply]);

  // Цикл опроса: частота зависит от состояния окна; в скрытой вкладке — пауза.
  useEffect(() => {
    let cancelled = false;
    const schedule = () => {
      if (cancelled) return;
      const base = openRef.current ? OPEN_INTERVAL : CLOSED_INTERVAL;
      const delay = failures.current ? Math.min(MAX_BACKOFF, base * 2 ** Math.min(failures.current, 4)) : base;
      timer.current = window.setTimeout(run, delay);
    };
    const run = async () => {
      if (document.visibilityState === "visible" && (openRef.current || hasDialogRef.current !== false)) await poll();
      schedule();
    };
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (timer.current) window.clearTimeout(timer.current);
      void run();
    };
    // Первый запрос — узнать, есть ли уже переписка в этом браузере (диалог при этом не создаётся).
    const first = window.setTimeout(run, openRef.current ? OPEN_INTERVAL : Math.max(0, 1200 - performance.now()));
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onVisible);
    return () => {
      cancelled = true;
      window.clearTimeout(first);
      if (timer.current) window.clearTimeout(timer.current);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onVisible);
    };
  }, [poll]);

  // Открытие: свежие данные, отметка о прочтении, прокрутка вниз, фокус в поле ввода (на компьютере).
  useEffect(() => {
    if (!open) return;
    void poll().finally(() => {
      setLoading(false);
      requestAnimationFrame(() => scrollToBottom());
    });
    if (hasDialogRef.current) void postJson("/api/webchat/read", {}).catch(() => undefined);
    if (focusOnOpen.current && window.matchMedia("(pointer: fine)").matches) inputRef.current?.focus();
  }, [open, poll, scrollToBottom]);

  // Положение и доступная высота окна учитывают мобильную клавиатуру.
  useLayoutEffect(() => {
    const vv = window.visualViewport;
    const panel = panelRef.current;
    if (!open || !vv || !panel) return;
    const fit = () => {
      const covered = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      panel.style.setProperty("--webchat-visible-height", `${vv.height}px`);
      panel.style.setProperty("--webchat-bottom-offset", `${covered}px`);
      if (atBottom.current) scrollToBottom();
    };
    fit();
    vv.addEventListener("resize", fit);
    vv.addEventListener("scroll", fit);
    return () => {
      vv.removeEventListener("resize", fit);
      vv.removeEventListener("scroll", fit);
    };
  }, [open, scrollToBottom]);

  // Esc закрывает окно.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMode("closed");
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      captchaAttempt.current?.abort();
    };
  }, [open]);

  const saveDraft = (value: string) => {
    try {
      if (value) sessionStorage.setItem(DRAFT_KEY, value);
      else sessionStorage.removeItem(DRAFT_KEY);
    } catch {
      // хранилище недоступно
    }
  };

  // Сообщения уходят строго по очереди: первое создаёт диалог и cookie, следующие идут уже в него.
  const flush = useCallback(async () => {
    if (sending.current) return;
    sending.current = true;
    try {
      while (queue.current.length) {
        const item = queue.current[0]!;
        const payload = { text: item.text, key: item.localKey, consent: item.consent === true, source: window.location.pathname };
        let response: Response;
        try {
          response = await postJson("/api/webchat/messages", payload);
        } catch {
          markFailed(item, "Нет связи с сервером. Сообщение не отправлено.");
          continue;
        }
        if (response.status === 422 && captchaRef.current) {
          const attempt = new AbortController();
          captchaAttempt.current = attempt;
          try {
            const captchaToken = await requestCaptchaToken(captchaRef.current, attempt.signal);
            if (!captchaToken || attempt.signal.aborted) throw new Error("SmartCaptcha verification interrupted");
            response = await postJson("/api/webchat/messages", { ...payload, captchaToken });
          } catch {
            markFailed(item, "Не удалось завершить проверку заявки. Попробуйте ещё раз.");
            continue;
          } finally {
            captchaAttempt.current = null;
          }
        }
        if (response.ok) {
          const data = (await response.json()) as { message: ServerMessage; reply?: ServerMessage; canSubmit?: boolean };
          queue.current.shift();
          setHasDialog(true);
          setCanSubmit(Boolean(data.canSubmit));
          const incoming = data.reply ? [data.message, data.reply] : [data.message];
          setMessages((list) => {
            const rest = list.filter((m) => m.localKey !== item.localKey);
            return merge(rest, incoming);
          });
          const latest = data.reply ?? data.message;
          if (!cursor.current.after || Number(latest.id) > Number(cursor.current.after)) cursor.current.after = latest.id;
          setDialogStatus("open");
          requestAnimationFrame(() => scrollToBottom(true));
          continue;
        }
        const error = await response.json().catch(() => ({}) as { error?: string });
        if (error.error === "consent") setHasDialog(false);
        const reason =
          response.status === 429
            ? "Слишком много сообщений подряд. Подождите немного и повторите."
            : error.error === "too_long"
              ? `Сообщение длиннее ${MAX_LENGTH} символов.`
              : error.error === "captcha_required" || error.error === "captcha_unavailable"
                ? "Не удалось подтвердить заявку. Попробуйте ещё раз или воспользуйтесь контактами."
                : error.error === "consent"
                ? "Сеанс чата завершился. Ознакомьтесь с уведомлением и отправьте сообщение снова."
                : "Сервер временно недоступен. Сообщение не отправлено.";
        markFailed(item, reason);
      }
    } finally {
      sending.current = false;
    }
    function markFailed(item: LocalMessage, reason: string) {
      queue.current = queue.current.filter((q) => q.localKey !== item.localKey);
      setMessages((list) => list.map((m) => (m.localKey === item.localKey ? { ...m, state: "failed" } : m)));
      setNotice(reason);
    }
  }, [scrollToBottom]);

  const send = (preset?: string) => {
    const value = (preset ?? text).replace(/\r\n?/g, "\n").trim();
    if (!value) return;
    if (value.length > MAX_LENGTH) {
      setNotice(`Сообщение длиннее ${MAX_LENGTH} символов — сократите его или разделите на части.`);
      return;
    }
    const key = crypto.randomUUID();
    const item: LocalMessage = {
      id: `local-${key}`, localKey: key, from: "visitor", text: value,
      createdAt: new Date().toISOString(), state: "sending", consent: showConsentNotice,
    };
    setMessages((list) => [...list, item]);
    if (!preset) {
      setText("");
      saveDraft("");
    }
    setNotice(null);
    queue.current.push(item);
    requestAnimationFrame(() => scrollToBottom(true));
    void flush();
  };

  // Повтор — с тем же ключом: если первая попытка всё-таки сохранилась, дубля не будет.
  const retry = (item: LocalMessage) => {
    const retryItem: LocalMessage = { ...item, state: "sending", consent: item.consent || showConsentNotice };
    setMessages((list) => list.map((m) => (m.localKey === item.localKey ? retryItem : m)));
    setNotice(null);
    queue.current.push(retryItem);
    void flush();
  };
  const discard = (item: LocalMessage) => {
    setMessages((list) => list.filter((m) => m.localKey !== item.localKey));
    setText((current) => current || item.text);
  };

  const loadEarlier = async () => {
    const first = messages.find((m) => !m.state);
    if (!first) return;
    const el = listRef.current;
    const height = el?.scrollHeight ?? 0;
    try {
      const response = await fetch(`/api/webchat?before=${first.id}`, { cache: "no-store", credentials: "same-origin" });
      if (!response.ok) throw new Error();
      apply((await response.json()) as Updates, "prepend");
      requestAnimationFrame(() => {
        if (el) el.scrollTop = el.scrollHeight - height;
      });
    } catch {
      setNotice("Не удалось загрузить ранние сообщения. Повторите позже.");
    }
  };

  if (isAdmin) return null;
  return (
    <>
      {!open ? <WebChatLauncher visible={launcherVisible} unread={unread} onOpen={() => openChat(true)} /> : null}

      {open ? (
        <div
          ref={panelRef}
          onPointerDown={keepChatOpen}
          onFocusCapture={keepChatOpen}
          onWheel={keepChatOpen}
          role="dialog"
          aria-modal="false"
          aria-labelledby="webchat-title"
          className="ym-hide-content fixed inset-x-3 bottom-[calc(0.75rem+var(--webchat-bottom-offset,0px))] z-50 flex h-[min(420px,64dvh,calc(var(--webchat-visible-height,100dvh)-1.5rem))] flex-col overflow-hidden rounded-[var(--radius-card)] border border-line bg-white shadow-[0_24px_60px_-24px_rgba(38,55,70,0.5)] sm:left-auto sm:right-5 sm:bottom-[calc(1.25rem+var(--webchat-bottom-offset,0px))] sm:h-[min(480px,calc(var(--webchat-visible-height,100dvh)-2.5rem))] sm:w-[344px]"
          data-testid="webchat-panel"
        >
          <header className="flex shrink-0 items-center gap-3 bg-dark px-4 py-3 text-white">
            <span aria-hidden="true" className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-bronze-soft text-[1rem] font-semibold text-dark">
              А
            </span>
            <span className="min-w-0 flex-1">
              <span id="webchat-title" className="block text-[1rem] leading-tight font-medium">
                Анастасия
              </span>
              <span className="block truncate text-[0.75rem] text-on-dark">Онлайн-консультант компании «Интегро»</span>
            </span>
            <button
              type="button"
              onClick={() => setMode("closed")}
              aria-label="Свернуть чат"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white/80 hover:bg-white/10 hover:text-white"
            >
              <X aria-hidden="true" className="h-5 w-5" />
            </button>
          </header>

          <p aria-live="polite" className="shrink-0 border-b border-line bg-mist/60 px-4 py-1.5 text-[0.75rem] text-muted" data-testid="webchat-status">
            {offline ? (
              <span className="text-danger">Нет связи с сервером. Повторяем попытку…</span>
            ) : automated ? (
              "Виртуальный консультант · GigaChat"
            ) : typing ? (
              <span className="text-ink">Анастасия печатает…</span>
            ) : dialogStatus === "closed" ? (
              "Диалог завершён. Если появятся вопросы — напишите, мы продолжим."
            ) : workingHours ? (
              `Отвечаем: ${workingHours.charAt(0).toLowerCase()}${workingHours.slice(1)}`
            ) : (
              "Ответ придёт в этом окне"
            )}
          </p>

          <div
            ref={listRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
              if (atBottom.current) setNewBelow(false);
            }}
            className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4"
            aria-label="Сообщения"
          >
            {hasMore ? (
              <p className="mb-3 text-center">
                <button type="button" onClick={loadEarlier} className="text-[0.8125rem] font-medium text-bronze-deep underline underline-offset-2">
                  Показать предыдущие сообщения
                </button>
              </p>
            ) : null}
            <ol className="space-y-2.5">
              {/* Приветствие — часть интерфейса, в переписке на сервере его нет. */}
              {!hasMore ? (
                <li className="flex justify-start" data-testid="webchat-greeting">
                  <div className="max-w-[85%] rounded-[14px] rounded-bl-[4px] bg-mist px-3.5 py-2.5 text-[0.9375rem] leading-snug text-ink">{automated ? AUTO_GREETING : GREETING}</div>
                </li>
              ) : null}
              {messages.map((m) => (
                <li key={m.localKey ?? m.id} className={`flex flex-col ${m.from === "visitor" ? "items-end" : "items-start"}`} data-testid={`webchat-message-${m.from}`}>
                  <div
                    className={`max-w-[85%] rounded-[14px] px-3.5 py-2.5 text-[0.9375rem] leading-snug break-words whitespace-pre-wrap ${
                      m.from === "visitor" ? "rounded-br-[4px] bg-dark text-white" : "rounded-bl-[4px] bg-mist text-ink"
                    } ${m.state === "failed" ? "opacity-70" : ""}`}
                  >
                    {m.from === "consultant" ? renderConsultantLinks(m.text, () => setMode("closed")) : m.text}
                  </div>
                  {m.id === confirmationId ? (
                    <button
                      type="button"
                      onClick={() => { if (!sending.current) send(webLeadConfirm); }}
                      disabled={sendingMessage}
                      className="mt-1.5 inline-flex min-h-12 w-[85%] items-center justify-center rounded-[var(--radius-control)] bg-dark px-4 py-2.5 text-center text-[0.9375rem] font-semibold text-white hover:bg-dark-800 disabled:opacity-50"
                    >
                      {webLeadConfirm}
                    </button>
                  ) : null}
                  <span className="mt-0.5 inline-flex items-center gap-1 px-1 text-[0.6875rem] text-muted">
                    {m.state === "sending" ? (
                      <>
                        <Clock aria-hidden="true" className="h-3 w-3" /> Отправляется…
                      </>
                    ) : m.state === "failed" ? (
                      <span className="inline-flex flex-wrap items-center gap-x-2 text-danger">
                        <AlertCircle aria-hidden="true" className="h-3 w-3" />
                        <span>Не отправлено</span>
                        <button type="button" onClick={() => retry(m)} className="inline-flex items-center gap-0.5 font-medium underline underline-offset-2">
                          <RotateCw aria-hidden="true" className="h-3 w-3" /> Повторить
                        </button>
                        <button type="button" onClick={() => discard(m)} className="font-medium text-muted underline underline-offset-2">
                          В поле ввода
                        </button>
                      </span>
                    ) : (
                      <>
                        {formatTime(m.createdAt)}
                        {m.from === "visitor" ? <Check aria-label="доставлено" className="h-3 w-3" /> : null}
                      </>
                    )}
                  </span>
                </li>
              ))}
            </ol>
            {loading ? (
              <p className="mt-3 flex items-center justify-center gap-2 text-[0.8125rem] text-muted">
                <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> Загружаем переписку…
              </p>
            ) : null}
          </div>

          {newBelow ? (
            <button
              type="button"
              onClick={() => scrollToBottom(true)}
              className="absolute right-1/2 bottom-[7.5rem] inline-flex translate-x-1/2 items-center gap-1 rounded-full bg-dark px-3 py-1.5 text-[0.75rem] font-medium text-white shadow"
            >
              <ArrowDown aria-hidden="true" className="h-3.5 w-3.5" /> Новые сообщения
            </button>
          ) : null}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
            className="shrink-0 border-t border-line bg-white px-3 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]"
          >
            {automated ? (
              <div className="mb-2 flex gap-2 text-sm font-medium">
                <Link href="/kontakty" onClick={() => setMode("closed")} className="inline-flex min-h-11 flex-1 items-center justify-center rounded-[var(--radius-control)] border border-line px-2 text-center text-bronze-deep hover:bg-mist">Контакты</Link>
              </div>
            ) : null}
            {notice ? (
              <p role="alert" className="mb-2 text-[0.8125rem] text-danger">
                {notice}
              </p>
            ) : null}
            <div ref={captchaRef} className="mb-2 empty:hidden" />
            {showConsentNotice ? (
              <p id="webchat-consent-notice" className="mb-2 text-[0.75rem] leading-snug text-muted">
                Отправляя первое сообщение, вы даёте согласие на обработку данных из чата по{" "}
                <Link href={policyHref} target="_blank" className="text-link">политике обработки персональных данных</Link>.
              </p>
            ) : null}
            <div className="flex items-end gap-2">
              <label htmlFor="webchat-input" className="sr-only">
                Сообщение консультанту
              </label>
              <textarea
                id="webchat-input"
                aria-describedby={showConsentNotice ? "webchat-consent-notice" : undefined}
                ref={inputRef}
                rows={1}
                value={text}
                maxLength={MAX_LENGTH + 200}
                onChange={(e) => {
                  setText(e.target.value);
                  saveDraft(e.target.value);
                  const el = e.target;
                  el.style.height = "auto";
                  el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
                }}
                onKeyDown={(e) => {
                  // Enter — отправить, Shift+Enter — новая строка; во время набора через IME Enter не отправляет.
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    send();
                  }
                }}
                placeholder="Напишите сообщение…"
                className="block max-h-[120px] min-h-11 w-full resize-none rounded-[var(--radius-control)] border border-line-strong bg-white px-3 py-2.5 text-[16px] leading-snug text-ink focus:border-dark focus:outline-none sm:text-[0.9375rem]"
              />
              <button
                type="submit"
                aria-label={showConsentNotice ? "Отправить сообщение с согласием" : "Отправить сообщение"}
                disabled={!text.trim()}
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--radius-control)] bg-dark text-white hover:bg-dark-800 disabled:opacity-40"
              >
                <Send aria-hidden="true" className="h-4.5 w-4.5" />
              </button>
            </div>
            {text.length > MAX_LENGTH - 200 ? (
              <p className={`mt-1 text-right text-[0.6875rem] tabular-nums ${text.length > MAX_LENGTH ? "text-danger" : "text-muted"}`}>
                {text.length}/{MAX_LENGTH}
              </p>
            ) : null}
          </form>
        </div>
      ) : null}
    </>
  );
}
