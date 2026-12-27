import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verifyRequestCaptcha } from "@/lib/smartcaptcha";
import { GET } from "@/app/api/request-captcha/route";

describe("SmartCaptcha формы заявки", () => {
  beforeEach(() => {
    vi.stubEnv("SITE_URL", "https://intsoftholding.ru");
    vi.stubEnv("SMARTCAPTCHA_SITE_KEY", "test-public-key");
    vi.stubEnv("SMARTCAPTCHA_SERVER_KEY", "test-secret-key");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("публикует только клиентский ключ и не кеширует настройку", async () => {
    const response = GET();
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ siteKey: "test-public-key" });
  });

  it("отклоняет отсутствующий, пустой или слишком длинный токен без обращения к Яндексу", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    for (const token of [null, " ", "a".repeat(8193)]) {
      expect(await verifyRequestCaptcha(token)).toBe("invalid");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("принимает успешную проверку на зарегистрированном домене", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ status: "ok", host: "www.intsoftholding.ru" }));
    expect(await verifyRequestCaptcha("test-token")).toBe("ok");
    const [url, options] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://smartcaptcha.cloud.yandex.ru/validate");
    expect(options).toMatchObject({ method: "POST", redirect: "error", cache: "no-store" });
    expect(String(options?.body)).toBe("secret=test-secret-key&token=test-token");
  });

  it.each([
    [{ status: "ok", host: "intsoftholding.ru.example.org" }, "invalid"],
    [{ status: "failed" }, "invalid"],
    [{ status: "ok", host: "" }, "unavailable"],
  ])("обрабатывает ответ Яндекса %j", async (reply, expected) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json(reply));
    expect(await verifyRequestCaptcha("test-token")).toBe(expected);
  });

  it("блокирует заявки при ошибке сети или неполной настройке, но допускает работу до подключения ключей", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network failure"));
    expect(await verifyRequestCaptcha("test-token")).toBe("unavailable");
    vi.stubEnv("SMARTCAPTCHA_SERVER_KEY", undefined);
    expect(GET().status).toBe(503);
    expect(await verifyRequestCaptcha("test-token")).toBe("unavailable");
    vi.stubEnv("SMARTCAPTCHA_SITE_KEY", undefined);
    expect(await GET().json()).toEqual({ siteKey: null });
    expect(await verifyRequestCaptcha(null)).toBe("ok");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("отключает отправку в production без обоих ключей", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SMARTCAPTCHA_SITE_KEY", undefined);
    vi.stubEnv("SMARTCAPTCHA_SERVER_KEY", undefined);
    expect(GET().status).toBe(503);
    expect(await verifyRequestCaptcha(null)).toBe("unavailable");
  });

});
