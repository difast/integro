import "server-only";
import { answerWebQuestion, localWebAnswer, questionForGuidance, type WebQuestion } from "./answers";
import { contextualQuestions, describeWebChatTopics, resolveContextualOrdinal, webChatTopics, type ContextualQuestion, type WebChatTopic } from "./context";
import { selectGigaChatAnswer } from "./gigachat";
import type { WebLead } from "./lead";
import { recommendWebNeed, type NeedContext, type NeedGoal } from "./needs";

const objects: readonly WebChatTopic[] = ["apartment", "property", "car", "equipment", "business"];
const situations: readonly ["fire" | "flood" | "collision" | "repair" | "damage", WebChatTopic][] = [
  ["fire", "fire"], ["flood", "flood"], ["collision", "collision"], ["repair", "repair"], ["damage", "damage"],
];

const marketPages: Partial<Record<WebChatTopic, string>> = {
  apartment: "ocenka-kvartiry", car: "ocenka-avtomobilya", business: "ocenka-biznesa",
};

const objectives = {
  market_value: "Клиенту нужна рыночная стоимость объекта, например для банка, наследства, продажи или раздела.",
  damage_amount: "Клиенту нужно обосновать денежный размер ущерба, возмещения или расходов на восстановление.",
  research: "Клиенту нужно установить причину повреждений, характер дефектов или качество работ.",
} satisfies Partial<Record<NeedGoal, string>>;

type ContextualGoal = keyof typeof objectives;
const goalSummaries: Record<ContextualGoal, string> = {
  market_value: "Оценка рыночной стоимости",
  damage_amount: "Оценка размера ущерба",
  research: "Экспертное исследование причин или дефектов",
};
type Plan = { question: WebQuestion; answer: string };

export function shouldConsiderWebChatContext(question: WebQuestion, detail: string, previous?: WebLead): boolean {
  return Boolean(detail && !question.informational && (question.clarification || (!question.hasDetails && !previous?.described)) &&
    !/^(?:отменить заявку|отмена заявки|не отправляйте заявку|отправ(?:ить|ьте|ляйте) заявку|подтверждаю|да|нет)[.! ]*$/iu.test(detail) &&
    !/сколько (?:стоит|будет стоить)|стоимост[ьи].{0,12}(?:услуги|оценки|экспертизы)|как долго|сроки работы/iu.test(detail) &&
    !Object.keys(question.choices).some((key) => ["electronic", "documents", "inspection", "report"].includes(key)));
}

export async function planWebChatReply(input: {
  question: WebQuestion;
  detail: string;
  previous?: WebLead;
  history: readonly string[];
}): Promise<Plan> {
  const { question, detail, previous } = input;
  if (!shouldConsiderWebChatContext(question, detail, previous)) return { question, answer: await answerWebQuestion(question) };

  // В запрос попадают только перечисленные в коде метки, никогда значения из БД и формы.
  const earlier = input.history.slice(-4).map(webChatTopics).filter((topics) => topics.length > 0);
  const current = webChatTopics(detail);
  const all = new Set([...earlier.flat(), ...current]);
  const scenario = situations.find(([, topic]) => current.includes(topic))?.[0] ??
    (previous?.need && previous.need !== "unclear" ? previous.need : situations.find(([, topic]) => all.has(topic))?.[0]);
  const context: NeedContext = question.clarification && question.clarification !== "unclear" ? question.clarification : scenario ?? "unclear";
  const hasObject = objects.some((topic) => all.has(topic));

  const recommend = (goal: ContextualGoal): Plan => {
    const subject = objects.find((topic) => current.includes(topic)) ?? objects.find((topic) => all.has(topic));
    const page = goal === "market_value" && subject ? marketPages[subject] : undefined;
    const recommendation = { ...questionForGuidance(recommendWebNeed(goal, context), page), goalSummary: goalSummaries[goal] };
    return { question: recommendation, answer: localWebAnswer(recommendation) };
  };

  const ordinal = resolveContextualOrdinal(detail, previous?.clarificationQuestion);
  if (ordinal) return recommend(ordinal);
  if (!current.length || (!hasObject && !scenario)) return { question, answer: await answerWebQuestion(question) };

  const seenNow = (...topics: WebChatTopic[]) => topics.some((topic) => current.includes(topic));
  const plausible: ContextualGoal[] = [];
  if (hasObject && (seenNow("market", "inheritance", "transaction") || (!scenario && seenNow("bank")))) plausible.push("market_value");
  if (seenNow("amount") || (scenario && seenNow("restoration", "insurance") && !seenNow("cause", "quality"))) plausible.push("damage_amount");
  if (seenNow("cause", "quality")) plausible.push("research");

  const clarifications: ContextualQuestion[] = ["ask_result"];
  if (scenario || all.has("damage")) clarifications.push("ask_damage_or_cause");
  if (all.has("court")) clarifications.push("ask_court");

  // Противоречивый или неопределённый ответ может привести только к уточнению.
  const mayRecommend = plausible.length === 1 && !seenNow("uncertainty") &&
    !/(?<!\p{L})не\s+(?:нужно|хочу|оценка|оценивать|определять|выяснять|интересует|для|требуется|требует|просил|запрашивал|буду)(?!\p{L})/iu.test(detail);
  const goal = mayRecommend ? plausible[0] : undefined;
  const options = [
    ...clarifications.map((code) => `${code}: ${contextualQuestions[code]}`),
    ...(goal ? [`${goal}: ${objectives[goal]}`] : []),
  ];
  const fallback = { question, answer: localWebAnswer(question) };
  try {
    const history = earlier.map((topics, index) => `Предыдущая реплика клиента ${index + 1}: ${describeWebChatTopics(topics)}.`);
    const lastQuestion = previous?.clarificationQuestion;
    const contextText = [
      ...history,
      lastQuestion && `Предыдущий вопрос консультанта: ${contextualQuestions[lastQuestion]}`,
      `Текущая реплика клиента: ${describeWebChatTopics(current)}.`,
      "Выбери, какой шаг лучше всего соответствует цели, подтверждённой текущей репликой с учётом предыдущих. Если подтверждения недостаточно, выбери уточнение.",
    ].filter(Boolean).join("\n");
    const code = await selectGigaChatAnswer(options.join("\n"), contextText);
    if (goal && code === goal) return recommend(goal);
    const clarification = clarifications.find((item) => item === code);
    if (!clarification) return fallback;
    const next = questionForGuidance({
      context, service: "", clarify: true, answer: contextualQuestions[clarification], signal: "нужно уточнить цель обращения",
    });
    next.clarificationQuestion = clarification;
    return { question: next, answer: localWebAnswer(next) };
  } catch {
    console.warn("[webchat] GigaChat context unavailable");
    return fallback;
  }
}
