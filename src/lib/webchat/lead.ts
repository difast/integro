import { isValidPhone, limits, validateRequest } from "@/lib/request-form";
import type { WebQuestion } from "./answers";
import type { NeedContext } from "./needs";
import type { ContextualQuestion } from "./context";

export const webLeadConfirm = "Отправить заявку";

export type WebLead = {
  name: string;
  email: string;
  phone: string;
  message: string;
  service: string;
  page: string;
  need?: NeedContext;
  firstMessageId?: string;
  clarificationQuestion?: ContextualQuestion;
  described: boolean;
  step: "task" | "contact" | "confirm";
};

const emailPattern = /[\p{L}\d.!#$%&'*+/=?^_`{|}~-]+@[\p{L}\d-]+(?:\.[\p{L}\d-]+)+/iu;
const phonePattern = /(?<![\p{L}\d])\+?\d(?:[\d ().-]*\d)?(?![\p{L}\d])/gu;
const namePattern = /^[\p{Lu}][\p{L}'’-]*(?: +[\p{Lu}][\p{L}'’-]*){0,2}$/u;
const nameWithLabel = /(?:меня зовут|имя\s*:|зовите меня)\s+([\p{L}'’-]+(?: +[\p{L}'’-]+){0,2})(?=[\s]*[,.;!\n]|$)/iu;
const filler = /^(?:да|нет|не надо|спасибо|понятно|хорошо|ок|привет|здравствуйте|добрый день)[.! ]*$/iu;

export function readLeadMessage(text: string) {
  const email = text.match(emailPattern)?.[0] ?? "";
  const phone = [...text.replace(email, "").matchAll(phonePattern)]
    .map(([part]) => part)
    .find((part) => part.length <= limits.phone && isValidPhone(part)) ?? "";
  const labelled = nameWithLabel.exec(text);
  const rest = text.replace(email, "").replace(phone, "").replace(labelled?.[0] ?? "", "")
    .replace(/(?<!\p{L})(?:телефон|номер|почта|email|e-mail|для связи|звоните|заявка|контакты?)\s*[:—-]\s*$/iu, "")
    .replace(/^[\s,;:—.-]+|[\s,;:—.-]+$/gu, "").trim();
  const hasContact = Boolean(email || phone);
  const name = labelled?.[1] ?? (hasContact && namePattern.test(rest) && !filler.test(rest) ? rest : "");
  return { email, phone, name: name.slice(0, limits.name), detail: name === rest ? "" : rest };
}

const confirmation = /^(?:(?:да[, ]+)?отправ(?:ить|ьте|ляйте) заявку|подтверждаю(?: заявку)?|да)[.! ]*$/iu;
const cancellation = /^(?:отменить заявку|отмена заявки|не отправляйте заявку|не нужно|нет)[.! ]*$/iu;
const contactNote = "Как с вами связаться? Напишите телефон или email. Можно добавить имя.";
const taskNotes: Record<string, string> = {
  ocenka: "Что нужно оценить и для какой цели — например, для банка, наследства или сделки?",
  "sudebnaya-ekspertiza": "Что требуется исследовать? Если суд уже назначил экспертизу, какие вопросы поставлены перед экспертом?",
  "ekspertnye-issledovaniya": "Какой объект нужно исследовать и какие вопросы должен разобрать специалист?",
};
const defaultTaskNote = "Что нужно оценить или исследовать и для какой цели? Если есть важные обстоятельства, укажите их здесь.";

export function advanceWebLead(
  previous: WebLead | undefined,
  raw: string,
  input: ReturnType<typeof readLeadMessage>,
  question: WebQuestion,
  answer: string,
): { draft?: WebLead; submit?: WebLead; text: string } {
  if (previous && cancellation.test(raw)) return { text: "Черновик заявки отменён. Если понадобится помощь, напишите в чат." };
  if (confirmation.test(raw) && (previous?.step === "confirm" || raw.trim().toLowerCase() !== "да")) {
    if (previous?.step === "confirm") return { submit: previous, text: "" };
    if (!previous) return { text: "Расскажите, по какой задаче вы хотите оставить заявку, и я помогу её оформить." };
  }

  const email = input.email.length <= limits.email ? input.email : "";
  const hasContact = Boolean(input.phone || email);
  if (!previous && !question.wantsRequest && !question.relevant && !hasContact) {
    return { text: answer || "Расскажите, с какой задачей вам нужна помощь. Могу ответить по услугам или оформить заявку." };
  }
  const { detail } = input;
  const nameOnly = previous?.step === "contact" && namePattern.test(detail) && !filler.test(detail) &&
    !question.wantsRequest && !question.relevant;
  const meaningfulDetail = question.hasDetails && detail.length < 10 ? `Задача: ${detail}` : detail;
  const detailToSave = !nameOnly && meaningfulDetail.length >= 10 && !filler.test(detail) && !confirmation.test(raw) ? meaningfulDetail : "";
  const waitingForGoal = question.clarification ?? (question.hasDetails ? undefined : previous?.need);
  const draft: WebLead = {
    name: input.name || (nameOnly ? detail : "") || previous?.name || "",
    email: email || previous?.email || "",
    phone: input.phone || previous?.phone || "",
    message: [previous?.message, detailToSave, question.goalSummary && `Цель обращения: ${question.goalSummary}.`].filter(Boolean).join("\n").slice(0, limits.message),
    service: waitingForGoal ? "" : question.service || previous?.service || "",
    page: waitingForGoal ? "" : question.page || previous?.page || "",
    need: waitingForGoal,
    firstMessageId: previous?.firstMessageId,
    clarificationQuestion: question.clarification ? question.clarificationQuestion : waitingForGoal ? previous?.clarificationQuestion : undefined,
    described: !waitingForGoal && Boolean(previous?.described || question.goalSummary ||
      (detailToSave && (question.hasDetails || (previous?.step === "task" && !question.isQuestion) || hasContact))),
    step: "task",
  };
  if (question.clarification) return { draft, text: answer };
  if (draft.described) draft.step = draft.email || draft.phone ? "confirm" : "contact";
  const errors = validateRequest({ ...draft, name: draft.name || "Посетитель сайта" }, true);
  if (errors.email || errors.phone) draft.step = draft.described ? "contact" : "task";
  if (errors.message) draft.step = "task";

  const note = waitingForGoal ? "Прежде чем оформить заявку, уточните, какой результат вам нужен."
    : draft.step === "task" ? taskNotes[draft.service] ?? defaultTaskNote : draft.step === "contact" ? contactNote
    : `Проверьте заявку перед отправкой.\nЗадача: ${draft.message}\nКонтакт: ${[draft.name, draft.phone, draft.email].filter(Boolean).join(", ")}\n\nЧтобы передать заявку в «Интегро», нажмите «${webLeadConfirm}» или напишите «Да». Если нужно, пришлите уточнение.`;
  return { draft, text: [answer, note].filter(Boolean).join("\n\n") };
}
