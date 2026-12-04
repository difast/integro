import { beforeEach, describe, expect, it, vi } from "vitest";
import { answerWebQuestion, understandWebQuestion } from "@/lib/webchat/answers";
import { selectGigaChatAnswer } from "@/lib/webchat/gigachat";
import { advanceWebLead, readLeadMessage } from "@/lib/webchat/lead";

vi.mock("@/lib/webchat/gigachat", () => ({ selectGigaChatAnswer: vi.fn() }));
const select = vi.mocked(selectGigaChatAnswer);

describe("автоответы веб-чата", () => {
  beforeEach(() => {
    select.mockReset();
  });

  it("подбирает ссылку на конкретную услугу и передаёт модели только готовые формулировки", async () => {
    select.mockResolvedValue("service");
    const input = readLeadMessage("Нужна оценка квартиры для банка. Иван Петров, ivan@example.test");
    const reply = await answerWebQuestion(understandWebQuestion(input.detail));
    expect(reply).toContain("[Оценка квартиры](/uslugi/ocenka-kvartiry)");
    const prompt = select.mock.calls[0]?.join(" ");
    expect(prompt).toBeDefined();
    expect(prompt).not.toContain("ivan@example.test");
    expect(prompt).not.toContain("Иван Петров");
  });

  it("учитывает тему предыдущих сообщений в ссылке и не обещает цену", async () => {
    const previous = understandWebQuestion("Оценка квартиры для банка");
    const reply = await answerWebQuestion(understandWebQuestion("Сколько это стоит?", null, previous));
    expect(reply).toContain("[Оценка квартиры](/uslugi/ocenka-kvartiry)");
    expect(reply).toContain("после знакомства с задачей");
    expect(select).not.toHaveBeenCalled();
  });

  it("подставляет проверенный ответ даже при произвольном ответе модели", async () => {
    select.mockResolvedValue("Оценка будет готова завтра.");
    expect(await answerWebQuestion(understandWebQuestion("Что вы оцениваете?"))).not.toContain("завтра");
  });

  it("собирает детали и контакт и ожидает подтверждения", () => {
    function next(text: string, previous?: Parameters<typeof advanceWebLead>[0]) {
      const input = readLeadMessage(text);
      return advanceWebLead(previous, text, input, understandWebQuestion(input.detail, null, previous), "");
    }
    const start = next("Сколько стоит оценка?");
    expect(start.draft?.step).toBe("task");
    const details = next("Квартира", start.draft);
    expect(details.draft?.step).toBe("contact");
    const contact = next("Иван, +7 (999) 123-45-67", details.draft);
    expect(contact.draft).toMatchObject({ name: "Иван", phone: "+7 (999) 123-45-67", service: "ocenka", step: "confirm" });
    expect(contact.submit).toBeUndefined();
    expect(next("Да", contact.draft).submit).toEqual(contact.draft);
    expect(next("Отменить заявку", contact.draft).draft).toBeUndefined();
  });
});
