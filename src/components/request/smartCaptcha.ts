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
    const timeout = window.setTimeout(fail, 10000);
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

export async function requestCaptchaToken(
  container: HTMLElement,
  signal: AbortSignal,
  onChallengeVisibility?: (visible: boolean) => void,
): Promise<string | null> {
  if (signal.aborted) throw new Error("SmartCaptcha verification interrupted");
  const configuration = new AbortController();
  const abort = () => configuration.abort();
  const configurationTimeout = window.setTimeout(abort, 5000);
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
  const sdk = await loadSdk();
  if (signal.aborted) throw new Error("SmartCaptcha verification interrupted");

  return new Promise((resolve, reject) => {
    let id: number | undefined;
    let hiddenTimer: number | undefined;
    let settled = false;
    let visible = false;
    const unsubscribe: (() => void)[] = [];
    const clear = () => {
      window.clearTimeout(timeout);
      window.clearTimeout(hiddenTimer);
      signal.removeEventListener("abort", fail);
      if (visible) onChallengeVisibility?.(false);
      for (const remove of unsubscribe) remove();
      if (id !== undefined) sdk.destroy(id);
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

    try {
      id = sdk.render(container, { sitekey, invisible: false, hl: "ru", callback: complete });
      unsubscribe.push(
        sdk.subscribe(id, "challenge-visible", () => {
          visible = true;
          window.clearTimeout(hiddenTimer);
          onChallengeVisibility?.(true);
        }),
        sdk.subscribe(id, "challenge-hidden", () => {
          visible = false;
          onChallengeVisibility?.(false);
          // У закрытого пользователем окна токена нет. Успешный callback может прийти следом.
          hiddenTimer = window.setTimeout(fail, 1000);
        }),
        sdk.subscribe(id, "network-error", fail),
        sdk.subscribe(id, "javascript-error", fail),
      );
      container.scrollIntoView({ block: "nearest", inline: "nearest" });
    } catch {
      fail();
    }
  });
}
