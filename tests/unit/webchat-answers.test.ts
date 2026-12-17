import { beforeEach, describe, expect, it, vi } from "vitest";
import { servicePages } from "@/config/service-pages";
import { answerWebQuestion, understandWebQuestion } from "@/lib/webchat/answers";
import { planWebChatReply } from "@/lib/webchat/guidance";
import { selectGigaChatAnswer } from "@/lib/webchat/gigachat";
import { advanceWebLead, readLeadMessage } from "@/lib/webchat/lead";

vi.mock("@/lib/webchat/gigachat", () => ({ selectGigaChatAnswer: vi.fn() }));
const select = vi.mocked(selectGigaChatAnswer);

describe("автоответы веб-чата", () => {
  beforeEach(() => {
    select.mockReset();
  });

  it.each(servicePages)("отвечает по конкретной странице $slug", async ({ shortTitle, slug, summary }) => {
    const question = understandWebQuestion(`Расскажите про ${shortTitle}`);
    expect(question.informational).toBe(true);
    expect(await answerWebQuestion(question)).toContain(`[${shortTitle}](/uslugi/${slug})`);
    expect(question.choices.service).toContain(summary);
    expect(select.mock.calls[0]?.[1]).toContain(`/uslugi/${slug}`);
  });

  it("распознаёт просьбу проверить смету и использует её страницу в уточнениях", async () => {
    const question = understandWebQuestion("Нужно проверить смету по ремонту квартиры");
    expect(question).toMatchObject({ page: "proverka-smet", service: "ekspertnye-issledovaniya", hasDetails: true });
    const followUp = understandWebQuestion("Какие документы пригодятся?", null, question);
    expect(followUp.link).toContain("/uslugi/proverka-smet");
    expect(followUp.choices.documents).toBeTruthy();
  });

  it("подбирает ссылку на конкретную услугу и передаёт модели только готовые формулировки", async () => {
    select.mockResolvedValue("recommend");
    const input = readLeadMessage("Нужно выяснить причину затопления квартиры. Иван Петров, ivan@example.test");
    const reply = await answerWebQuestion(understandWebQuestion(input.detail));
    expect(reply).toContain("[Строительно-техническая экспертиза](/uslugi/stroitelno-tehnicheskaya-ekspertiza)");
    const prompt = select.mock.calls[0]?.join(" ");
    expect(prompt).toBeDefined();
    expect(prompt).not.toContain("ivan@example.test");
    expect(prompt).not.toContain("Иван Петров");
  });

  it("учитывает тему предыдущих сообщений в ссылке и не обещает цену", async () => {
    const previous = understandWebQuestion("Нужно выяснить причину затопления квартиры");
    const reply = await answerWebQuestion(understandWebQuestion("Сколько это стоит?", null, previous));
    expect(reply).toContain("[Строительно-техническая экспертиза](/uslugi/stroitelno-tehnicheskaya-ekspertiza)");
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
    const start = next("Сколько стоит экспертное исследование?");
    expect(start.draft?.step).toBe("task");
    const object = next("Квартира", start.draft);
    expect(object.draft).toMatchObject({ step: "task", need: "unclear" });
    const details = next("Нужно выяснить причину повреждений", object.draft);
    expect(details.draft?.step).toBe("contact");
    const contact = next("Иван, +7 (999) 123-45-67", details.draft);
    expect(contact.draft).toMatchObject({ name: "Иван", phone: "+7 (999) 123-45-67", service: "ekspertnye-issledovaniya", step: "confirm" });
    expect(contact.submit).toBeUndefined();
    expect(next("Да", contact.draft).submit).toEqual(contact.draft);
    expect(next("Отменить заявку", contact.draft).draft).toBeUndefined();
  });
});

describe("уточнение задачи перед рекомендацией", () => {
  async function next(text: string, previous?: Parameters<typeof advanceWebLead>[0]) {
    const input = readLeadMessage(text);
    const question = understandWebQuestion(input.detail, null, previous);
    return advanceWebLead(previous, text, input, question, await answerWebQuestion(question));
  }

  it("при пожаре сначала выясняет цель, затем предлагает исследование расходов на восстановление и спрашивает контакт", async () => {
    select.mockResolvedValue("service");
    const initial = await next("У меня пострадала квартира после пожара, я не знаю что конкретно мне нужно");
    expect(initial).toMatchObject({ draft: { need: "fire", service: "", step: "task" } });
    expect(initial.text).toContain("причину пожара");
    expect(initial.text).not.toMatch(/ocenka-kvartiry|телефон|email/);
    const savedContact = await next("Иван, ivan@example.test", initial.draft);
    expect(savedContact.draft).toMatchObject({ step: "task", need: "fire", email: "ivan@example.test" });
    const resolved = await next("Для страховой", savedContact.draft);
    expect(resolved).toMatchObject({ draft: { service: "ekspertnye-issledovaniya", step: "confirm" } });
    expect(resolved.text).toContain("расходах на восстановление");
    expect(resolved.text).toContain("](/uslugi/ekspertnye-issledovaniya)");
    expect(resolved.text).not.toContain("ocenka-kvartiry");
  });

  it.each([
    ["Квартира пострадала при пожаре", "Страховая просит выяснить причину", "ekspertnye-issledovaniya", "ekspertnye-issledovaniya"],
    ["Квартиру затопило, с чего начать?", "Нужна сумма ущерба", "ekspertnye-issledovaniya", "ekspertnye-issledovaniya"],
    ["После ремонта появились трещины", "Хочу выяснить причину", "ekspertnye-issledovaniya", "stroitelno-tehnicheskaya-ekspertiza"],
    ["Нужна экспертиза квартиры, что выбрать?", "Суд уже назначил экспертизу", "sudebnaya-ekspertiza", "sudebnaya-ekspertiza"],
  ])("учитывает ответ на уточнение: %s", async (initial, detail, service, path) => {
    const turn = await next(initial);
    expect(turn.draft?.step).toBe("task");
    expect(turn.text).not.toContain("Напишите телефон");
    const resolved = await next(detail, turn.draft);
    expect(resolved.draft).toMatchObject({ service, step: "contact" });
    expect(resolved.text).toContain(`](/uslugi/${path})`);
    expect(resolved.text).toContain("Напишите телефон");
  });

  it.each([
    ["У семьи есть участок за городом", "Нужна оценка для нотариуса"],
    ["У нас на балансе промышленное оборудование", "Нужна рыночная стоимость для залога"],
  ])("отличает запрос на самостоятельную оценку: %s", async (initial, detail) => {
    const turn = await next(initial);
    expect(turn.draft).toMatchObject({ step: "task", service: "", need: "unclear" });
    expect(turn.text).toContain("какой результат вам нужен");
    expect(turn.text).not.toContain("Напишите телефон");
    const resolved = await next(detail, turn.draft);
    expect(resolved.text).toContain("Самостоятельные отчёты об оценке");
    expect(resolved.text).not.toContain("Напишите телефон");
  });

  it("отличает рецензию на существующий отчёт от подготовки нового отчёта", async () => {
    const appraisal = await next("Нужен отчёт об оценке квартиры");
    expect(appraisal.draft).toBeUndefined();
    expect(appraisal.text).toContain("Самостоятельные отчёты об оценке");
    const review = await next("Можно проверить отчёт об оценке квартиры?");
    expect(review.text).toContain("](/uslugi/ekspertnye-issledovaniya)");
    expect(review.text).not.toContain("Самостоятельные отчёты об оценке");
  });

  it("отвечает на справочный вопрос о заключении без запроса контакта", async () => {
    const result = await next("Можно получить заключение специалиста в электронном формате?");
    expect(result.text).toContain("Форма передачи заключения специалиста согласуется в договоре");
    expect(result.draft).toBeUndefined();
  });

  it("отличает назначенную экспертизу от назначенного заседания", async () => {
    const turn = await next("Квартира пострадала при пожаре");
    const hearing = await next("Суд назначил заседание по делу", turn.draft);
    expect(hearing.draft).toMatchObject({ step: "task", service: "" });
    expect(hearing.text).not.toContain("](/uslugi/sudebnaya-ekspertiza)");
  });

  it("не пытается оформить заявку по несвязанной теме", async () => {
    expect((await next("У меня сломался холодильник")).draft).toBeUndefined();
  });
});

describe("контекст нескольких сообщений", () => {
  it("помогает выбрать исследование по позднему уточнению и отправляет только метки", async () => {
    select.mockReset().mockResolvedValue("research");
    const previous = { need: "unclear" as const, step: "task" as const, service: "", page: "", name: "", phone: "", email: "", message: "", described: false };
    const detail = "Нужно понять, почему предыдущий подрядчик так сделал. maria@example.test";
    const question = understandWebQuestion(readLeadMessage(detail).detail, null, previous);
    const result = await planWebChatReply({
      question, detail, previous,
      history: ["У нас есть здание. Мария Иванова, +7 (999) 123-45-67, улица Мира, дом 158"],
    });
    expect(result.question).toMatchObject({ service: "ekspertnye-issledovaniya", goalSummary: "Экспертное исследование причин или дефектов", hasDetails: true });
    const context = select.mock.calls[0]?.[1];
    expect(context).toContain("недвижимость");
    expect(context).toContain("Текущая реплика клиента:");
    expect(context).not.toMatch(/Мария|Иванова|123-45-67|улица Мира|158|@example/);
  });

  it("отбрасывает направление, для которого в сообщениях нет подтверждения", async () => {
    select.mockReset().mockResolvedValue("court_order");
    const detail = "Квартира пострадала при пожаре";
    const question = understandWebQuestion(detail);
    const result = await planWebChatReply({ question, detail, history: [] });
    expect(result.question.clarification).toBe("fire");
    expect(result.answer).not.toContain("](/uslugi/sudebnaya-ekspertiza)");
  });

  it("понимает номер варианта из предыдущего вопроса и сохраняет цель в заявке", async () => {
    select.mockReset().mockResolvedValue("ask_damage_or_cause");
    const detail = "Квартира пострадала при пожаре";
    const first = await planWebChatReply({ question: understandWebQuestion(detail), detail, history: [] });
    const { draft } = advanceWebLead(undefined, detail, readLeadMessage(detail), first.question, first.answer);
    expect(draft?.clarificationQuestion).toBe("ask_damage_or_cause");
    const next = await planWebChatReply({
      question: understandWebQuestion("2", null, draft), detail: "2", previous: draft, history: [detail],
    });
    expect(next.question.service).toBe("ekspertnye-issledovaniya");
    const updated = advanceWebLead(draft, "2", readLeadMessage("2"), next.question, next.answer);
    expect(updated.draft?.step).toBe("contact");
    expect(updated.draft?.message).toContain("Цель обращения: Экспертное исследование причин или дефектов.");
  });
});
