"use client";

import { useActionState, useState } from "react";
import { AlertCircle, Loader2, LogIn } from "lucide-react";
import { cancelLoginCode, confirmLoginCode, login, type ActionState } from "@/app/admin/actions";
import { buttonClass } from "@/components/ui/Button";

const initial: ActionState = { status: "idle" };

export function LoginForm() {
  const [state, action, pending] = useActionState(login, initial);
  const [username, setUsername] = useState("");

  return (
    <form action={action} className="space-y-5">
      {state.status === "error" ? (
        <div
          role="alert"
          className="flex gap-3 rounded-[var(--radius-control)] border-l-[3px] border-danger bg-mist p-4 text-[0.9375rem] text-ink"
        >
          <AlertCircle aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-danger" />
          <p className="font-medium">{state.message}</p>
        </div>
      ) : null}
      <div>
        <label htmlFor="username" className="text-[0.9375rem] font-medium text-ink">
          Логин
        </label>
        <input
          id="username"
          name="username"
          type="email"
          value={username}
          onChange={(event) => setUsername(event.target.value)}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
          maxLength={254}
          className="mt-2 block w-full rounded-[var(--radius-control)] border border-line-strong bg-white px-4 py-3 text-base text-ink focus:border-dark focus:outline-none"
        />
      </div>
      <div>
        <label htmlFor="password" className="text-[0.9375rem] font-medium text-ink">
          Пароль
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          maxLength={256}
          className="mt-2 block w-full rounded-[var(--radius-control)] border border-line-strong bg-white px-4 py-3 text-base text-ink focus:border-dark focus:outline-none"
        />
      </div>
      <button type="submit" disabled={pending} className={buttonClass("primary", "w-full")}>
        {pending ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : <LogIn aria-hidden="true" className="h-4 w-4" />}
        Войти
      </button>
    </form>
  );
}

export function LoginCodeForm() {
  const [state, action, pending] = useActionState(confirmLoginCode, initial);
  return <div className="space-y-4">
    <p className="text-sm text-muted">Код отправлен на почту, указанную как логин. Он действует 10 минут.</p>
    <form action={action} className="space-y-4">
      {state.status === "error" && <p role="alert" className="rounded-lg bg-mist p-3 text-sm text-danger">{state.message}</p>}
      <label htmlFor="login-code" className="block text-sm font-medium">Код из письма</label>
      <input id="login-code" name="code" inputMode="numeric" autoComplete="one-time-code" required
        maxLength={6} pattern="[0-9]{6}"
        className="block min-h-12 w-full rounded-lg border border-line-strong bg-white px-4 text-lg tracking-widest" />
      <button disabled={pending} className={buttonClass("primary", "w-full")}>{pending ? "Проверяем…" : "Подтвердить вход"}</button>
    </form>
    <form action={cancelLoginCode}><button type="submit" className="text-link">Ввести пароль заново</button></form>
  </div>;
}
