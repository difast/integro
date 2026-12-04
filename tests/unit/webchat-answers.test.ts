import { beforeEach, describe, expect, it, vi } from "vitest";
import { answerWebChat } from "@/lib/webchat/answers";
import { selectGigaChatAnswer } from "@/lib/webchat/gigachat";

vi.mock("@/lib/webchat/gigachat", () => ({ selectGigaChatAnswer: vi.fn() }));

const select = vi.mocked(selectGigaChatAnswer);

describe("автоответы веб-чата", () => {
  beforeEach(() => {
    select.mockReset();
  });

  it("передаёт только распознанные темы и отвечает данными сайта", async () => {
    select.mockResolvedValue("contacts");
    expect(await answerWebChat("Подскажите телефон, пожалуйста. Иван Петров")).toContain("+7 (495) 741-94-01");
    expect(select.mock.calls[0]?.[1]).toBe("контакты");
  });

  it.each(["Сколько стоит оценка?", "Когда будет готов отчёт?", "У меня спор по оценке", "Как оценить квартиру после перепланировки?", "Какая погода?"])(
    "направляет к форме без запроса к GigaChat: %s",
    async (text) => {
      expect(await answerWebChat(text)).toContain("оставить заявку");
      expect(select).not.toHaveBeenCalled();
    },
  );

  it("заменяет произвольный текст модели ссылкой на форму", async () => {
    select.mockResolvedValue("Оценка будет готова завтра.");
    expect(await answerWebChat("Расскажите про оценку")).toContain("оставить заявку");
  });

  it("направляет к форме при недоступности GigaChat", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    select.mockRejectedValue(new Error("network error"));
    try {
      expect(await answerWebChat("Как проводится экспертиза?")).toContain("оставить заявку");
    } finally {
      warn.mockRestore();
    }
  });
});
