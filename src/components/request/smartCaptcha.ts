const scriptUrl = "https://smartcaptcha.cloud.yandex.ru/captcha.js?render=onload";

type CaptchaEvent = "challenge-visible" | "challenge-hidden" | "network-error" | "javascript-error";
type SmartCaptcha = {
  render(container: HTMLElement, options: { sitekey: string; invisible: false; hl: "ru"; callback: (token: string) => void }): number;
  destroy(id: number): void;
  subscribe(id: number, event: CaptchaEvent, handler: () => void): () => void;
};
type CaptchaWindow = Window & { smartCaptcha?: SmartCaptcha };
let sdkPromise: Promise<SmartCaptcha> | undefined;

function loadSdk() {
  const browser = window as CaptchaWindow;
  if (browser.smartCaptcha) return Promise.resolve(browser.smartCaptcha);
  sdkPromise ??= new Promise<SmartCaptcha>((resolve, reject) => {
    const script = document.createElement("script");
    const fail = () => {
      window.clearTimeout(timeout);
      script.remove();
      reject(new Error("SmartCaptcha script unavailable"));
    };
    const timeout = window.setTimeout(fail, 20000);
    script.src = scriptUrl;
    script.async = true;
    script.onload = () => {
      if (!browser.smartCaptcha) {
        fail();
        return;
      }
      window.clearTimeout(timeout);
      resolve(browser.smartCaptcha);
    };
    script.onerror = fail;
    document.head.append(script);
  }).catch((error: unknown) => {
    sdkPromise = undefined;
    throw error;
  });
  return sdkPromise;
}

function createCaptchaDialog() {
  const dialog = document.createElement("dialog");
  dialog.setAttribute("aria-label", "Проверка перед отправкой заявки");
  dialog.className = "fixed inset-0 m-auto w-[min(25rem,calc(100vw-1rem))] max-h-[calc(100dvh-1rem)] overflow-auto rounded-[var(--radius-panel)] bg-white p-4 text-ink shadow-xl backdrop:bg-dark-950/60";
  const header = document.createElement("div");
  header.className = "mb-3 flex items-center justify-between gap-2";
  const title = document.createElement("h2");
  title.className = "text-base font-semibold";
  title.textContent = "Подтвердите, что вы не робот";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "min-h-11 rounded-[var(--radius-control)] px-2 text-sm text-muted hover:bg-mist";
  cancel.textContent = "Отмена";
  header.append(title, cancel);
  const container = document.createElement("div");
  const loading = document.createElement("p");
  loading.setAttribute("role", "status");
  loading.textContent = "Загружаем проверку…";
  container.append(loading);
  dialog.append(header, container);
  return { dialog, container, loading, cancel };
}

export async function requestCaptchaToken(
  signal: AbortSignal,
  onChallengeVisibility?: (visible: boolean) => void,
): Promise<string | null> {
  if (signal.aborted) throw new Error("SmartCaptcha verification interrupted");
  const configuration = new AbortController();
  const abort = () => configuration.abort();
  const configurationTimeout = window.setTimeout(abort, 10000);
  signal.addEventListener("abort", abort, { once: true });
  let data: { siteKey?: unknown };
  try {
    const response = await fetch("/api/request-captcha", { cache: "no-store", signal: configuration.signal });
    if (!response.ok) throw new Error("SmartCaptcha configuration unavailable");
    data = await response.json();
  } finally {
    window.clearTimeout(configurationTimeout);
    signal.removeEventListener("abort", abort);
  }
  if (data.siteKey === null) return null;
  if (typeof data.siteKey !== "string" || !data.siteKey) throw new Error("Invalid SmartCaptcha configuration");
  const sitekey = data.siteKey;
  if (signal.aborted) throw new Error("SmartCaptcha verification interrupted");

  return new Promise((resolve, reject) => {
    const { dialog, container, loading, cancel } = createCaptchaDialog();
    let sdk: SmartCaptcha | undefined;
    let id: number | undefined;
    let hiddenTimer: number | undefined;
    let settled = false;
    let visible = false;
    const unsubscribe: (() => void)[] = [];
    const clear = () => {
      window.clearTimeout(timeout);
      window.clearTimeout(hiddenTimer);
      signal.removeEventListener("abort", fail);
      try {
        for (const remove of unsubscribe) remove();
        if (id !== undefined) sdk?.destroy(id);
      } finally {
        if (dialog.open) dialog.close();
        dialog.remove();
        if (visible) onChallengeVisibility?.(false);
      }
    };
    const complete = (token: string) => {
      if (settled) return;
      settled = true;
      // Синхронный callback SDK тоже обрабатывается после получения идентификатора.
      queueMicrotask(() => {
        try { clear(); } catch { /* Сбой закрытия виджета не меняет результат проверки. */ }
        if (token) resolve(token);
        else reject(new Error("SmartCaptcha verification interrupted"));
      });
    };
    const fail = () => complete("");
    const timeout = window.setTimeout(fail, 180000);
    signal.addEventListener("abort", fail, { once: true });
    cancel.addEventListener("click", fail);
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      fail();
    });

    document.body.append(dialog);
    dialog.showModal();
    void loadSdk().then((loaded) => {
      if (settled) return;
      sdk = loaded;
      loading.remove();
      id = loaded.render(container, { sitekey, invisible: false, hl: "ru", callback: complete });
      unsubscribe.push(
        loaded.subscribe(id, "challenge-visible", () => {
          if (settled || visible) return;
          visible = true;
          window.clearTimeout(hiddenTimer);
          // Задание Яндекса рисуется вне диалогов сайта.
          dialog.close();
          onChallengeVisibility?.(true);
        }),
        loaded.subscribe(id, "challenge-hidden", () => {
          if (settled || !visible) return;
          visible = false;
          onChallengeVisibility?.(false);
          dialog.showModal();
          // У закрытого пользователем окна токена нет. Успешный callback может прийти следом.
          hiddenTimer = window.setTimeout(fail, 1000);
        }),
        loaded.subscribe(id, "network-error", fail),
        loaded.subscribe(id, "javascript-error", fail),
      );
    }).catch(fail);
  });
}
