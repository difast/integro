"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Loader2, Send } from "lucide-react";
import { sendReply, type ReplyState } from "@/app/admin/obrashcheniya/actions";
import { REPLY_MAX_LENGTH } from "@/lib/chat/filters";
import { ActionMessage } from "@/components/admin/RequestEditor";

const initial: ReplyState = { status: "idle" };
const draftKey = (clientId: string) => `integro-reply-draft:${clientId}`;

function writeDraft(clientId: string, value: string) {
  try {
    if (value) sessionStorage.setItem(draftKey(clientId), value);
    else sessionStorage.removeItem(draftKey(clientId));
  } catch {
    // Хранилище недоступно (приватный режим) — черновик живёт только в состоянии формы.
  }
}

/**
 * Ответ оператора. Ключ отправки создаётся при открытии формы и меняется только после того,
 * как сервер обработал ответ с этим ключом: двойное нажатие или повтор запроса не отправят
 * сообщение дважды. После обработки (в том числе с ошибкой) поле очищается — неотправленное
 * сообщение остаётся в истории, и его можно повторить оттуда.
 *
 * Черновик хранится в sessionStorage этой вкладки (по карточке клиента): автообновление страницы,
 * переход в другой раздел или перезагрузка не стирают набранный текст. Закрытие вкладки — стирает.
 */
/** Сигнал «оператор печатает» для веб-чата: не чаще раза в TYPING_THROTTLE_MS, снимается при очистке поля и уходе из него. */
const TYPING_THROTTLE_MS = 2500;
function sendTyping(clientId: string, typing: boolean) {
  void fetch("/api/admin/webchat/typing", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientId, typing }),
  }).catch(() => undefined);
}

export function ReplyForm({
  clientId,
  channelLabel,
  disabledReason,
  typingSignal = false,
  hint,
}: {
  clientId: string;
  channelLabel: string;
  disabledReason: string | null;
  /** Веб-чат: передавать посетителю «Анастасия печатает…», пока оператор набирает ответ. */
  typingSignal?: boolean;
  hint?: string;
}) {
  const lastTyping = useRef(0);
  const signalTyping = (value: string) => {
    if (!typingSignal) return;
    const now = Date.now();
    if (!value.trim()) {
      if (lastTyping.current) sendTyping(clientId, false);
      lastTyping.current = 0;
      return;
    }
    if (now - lastTyping.current < TYPING_THROTTLE_MS) return;
    lastTyping.current = now;
    sendTyping(clientId, true);
  };
  const [state, action, pending] = useActionState(sendReply, initial);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [text, setText] = useState("");
  const handled = useRef<string | null>(null);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(draftKey(clientId));
      // Восстановление черновика из хранилища браузера возможно только после монтирования.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (saved) setText(saved.slice(0, REPLY_MAX_LENGTH));
    } catch {
      // см. writeDraft
    }
  }, [clientId]);

  useEffect(() => {
    if (state.resetKey && state.resetKey !== handled.current) {
      handled.current = state.resetKey;
      setKey(crypto.randomUUID());
      setText("");
      writeDraft(clientId, "");
    }
  }, [state, clientId]);

  if (disabledReason) {
    return <p className="rounded-[var(--radius-control)] border-l-[3px] border-bronze bg-mist px-4 py-3 text-[0.9375rem] text-ink">{disabledReason}</p>;
  }

  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="clientId" value={clientId} />
      <input type="hidden" name="idempotencyKey" value={key} />
      <div className="flex items-end gap-2">
        <label htmlFor="reply" className="sr-only">
          Ответ клиенту
        </label>
        <textarea
          id="reply"
          name="text"
          rows={2}
          required
          maxLength={REPLY_MAX_LENGTH}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            writeDraft(clientId, event.target.value);
            signalTyping(event.target.value);
          }}
          onBlur={() => {
            if (typingSignal && lastTyping.current) sendTyping(clientId, false);
            lastTyping.current = 0;
          }}
          onFocus={(event) => {
            // На телефоне экранная клавиатура появляется с задержкой — после неё возвращаем поле в видимую область.
            const field = event.currentTarget;
            window.setTimeout(() => field.scrollIntoView({ block: "nearest", behavior: "smooth" }), 300);
          }}
          aria-describedby="reply-hint"
          placeholder="Написать сообщение"
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
              event.preventDefault();
              if (!pending && text.trim()) event.currentTarget.form?.requestSubmit();
            }
          }}
          className="block min-h-11 max-h-28 w-full min-w-0 resize-y rounded-2xl border border-line-strong bg-mist/50 px-3.5 py-2 text-base text-ink focus:border-dark focus:outline-none lg:text-sm"
        />
        <button
          type="submit"
          disabled={pending || !text.trim()}
          aria-label={`Отправить в ${channelLabel}`}
          title={`Отправить в ${channelLabel}`}
          className="grid size-11 shrink-0 place-items-center rounded-full bg-dark text-white transition-colors hover:bg-dark-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {pending ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : <Send aria-hidden="true" className="size-4" />}
        </button>
      </div>
      <p id="reply-hint" className="text-[0.6875rem] leading-snug text-muted">
        {hint ?? "Ответ от имени бота. Диалог перейдёт оператору. Enter — отправить, Shift+Enter — новая строка. Не запрашивайте паспортные данные и реквизиты."}{" "}
        <span className="tabular-nums">{text.length}/{REPLY_MAX_LENGTH}</span>
      </p>
      <ActionMessage state={state} />
    </form>
  );
}
