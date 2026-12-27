const originalFetch = globalThis.fetch;
globalThis.fetch = function (url, options) {
  if (url === "https://smartcaptcha.cloud.yandex.ru/validate" && process.env.SMARTCAPTCHA_SERVER_KEY === "e2e-captcha-secret") {
    return Promise.resolve(Response.json({
      status: new URLSearchParams(String(options?.body)).get("token") === "e2e-captcha-response" ? "ok" : "failed",
      host: "intsoftholding.ru",
    }));
  }
  return originalFetch(url, options);
};
