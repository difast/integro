import { describe, expect, it } from "vitest";
import { validateRequest } from "@/lib/request-form";
import { describeRequestContext } from "@/lib/requests/context";

const ok = { name: "Иван", phone: "+7 (999) 123-45-67", email: "", message: "Нужна оценка квартиры" };

describe("validateRequest", () => {
  it("для запроса звонка достаточно телефона и согласия", () => {
    const callback = { name: "", phone: "+7 900 123-45-67", email: "", message: "" };
    expect(validateRequest(callback, true, "callback")).toEqual({});
    expect(validateRequest(callback, false, "callback")).toHaveProperty("consent");
    expect(validateRequest({ ...callback, phone: "" }, true, "callback")).toEqual({ phone: "Укажите номер телефона" });
  });

  it("accepts a valid request", () => {
    expect(validateRequest(ok, true)).toEqual({});
    expect(validateRequest({ ...ok, message: "" }, true)).toEqual({});
    expect(validateRequest({ ...ok, message: "Залив" }, true)).toEqual({});
  });

  it("requires a phone even when email is provided", () => {
    expect(validateRequest({ ...ok, phone: "", email: "ivan@example.ru" }, true)).toEqual({ phone: "Укажите номер телефона" });
  });

  it("requires name, phone and consent", () => {
    const errors = validateRequest({ name: "И", phone: "", email: "", message: "коротко" }, false);
    expect(Object.keys(errors).sort()).toEqual(["consent", "name", "phone"]);
  });

  it("checks phone characters and length", () => {
    expect(validateRequest({ ...ok, phone: "+7 999 abc 123 45 67" }, true).phone).toBeDefined();
    expect(validateRequest({ ...ok, phone: "12345" }, true).phone).toBeDefined();
    expect(validateRequest({ ...ok, phone: "8.999.123.45.67" }, true).phone).toBeUndefined();
  });

  it("checks email format", () => {
    expect(validateRequest({ ...ok, email: "ivan@" }, true).email).toBeDefined();
    expect(validateRequest({ ...ok, email: "почта@пример.рф" }, true).email).toBeUndefined();
  });
});

describe("контекст: регион с карты", () => {
  it("известный код субъекта подставляется названием, неизвестный игнорируется", () => {
    expect(describeRequestContext("/?region=RU-KGD&forma=okno")).toBe("Всплывающая форма; Регион на карте: Калининградская область");
    expect(describeRequestContext("/kontakty?region=RU-SEV")).toBe("Регион на карте: Севастополь");
    expect(describeRequestContext("/kontakty?region=<script>")).toBeNull();
    expect(describeRequestContext("/kontakty?region=constructor")).toBeNull();
  });
});

describe("describeRequestContext", () => {
  it("describes helper recommendation and service page", () => {
    expect(describeRequestContext("/kontakty?usluga=ekspertnye-issledovaniya&rekomendaciya=zaklyuchenie&obekt=realty")).toBe(
      "Помощник «Какой документ мне нужен?»: заключение специалиста (квартира или другая недвижимость); Страница услуги: Экспертные исследования",
    );
  });

  it("marks the popup form and detects the service page from the path", () => {
    expect(describeRequestContext("/uslugi/stroitelno-tehnicheskaya-ekspertiza?forma=okno")).toBe("Всплывающая форма; Страница услуги: Строительно-техническая экспертиза");
    expect(describeRequestContext("/uslugi/sudebnaya-ekspertiza?forma=okno")).toBe("Всплывающая форма; Страница услуги: Судебная экспертиза");
    expect(describeRequestContext("/uslugi/unknown?forma=okno")).toBe("Всплывающая форма");
  });

  it("ignores unknown values and pages without context", () => {
    expect(describeRequestContext("/kontakty?rekomendaciya=<script>&usluga=hack")).toBeNull();
    expect(describeRequestContext("/kontakty")).toBeNull();
    expect(describeRequestContext(null)).toBeNull();
    expect(describeRequestContext("/kontakty?usluga=ocenka")).toBeNull();
  });
});
