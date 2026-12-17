import "server-only";
import { company } from "@/config/company";
import { getServicePage, servicePages } from "@/config/service-pages";
import { services } from "@/config/services";
import { selectGigaChatAnswer } from "./gigachat";
import { recommendWebNeed, understandWebNeed, type NeedContext, type NeedGuidance } from "./needs";
import type { ContextualQuestion } from "./context";

const { phone, email } = company.contacts;
const contactDetails = [phone && `Телефон: ${phone}.`, email && `Почта: ${email}.`].filter(Boolean).join(" ");
const contactLink = "[Контакты «Интегро»](/kontakty)";
const processLink = "[Порядок работы и ответы на вопросы](/poryadok-raboty#voprosy)";
const serviceLink = "[Услуги «Интегро»](/uslugi)";
const helperLink = "[Какой документ нужен](/kakoy-dokument-nuzhen)";

const subjects = [
  { pattern: /строительн|дефект|трещин|качеств.{0,12}ремонт|залил|затоп|протеч/u, slug: "stroitelno-tehnicheskaya-ekspertiza" },
];
const namedServices = [
  { pattern: /судебн\p{L}* экспертиз\p{L}* ремонт/u, slug: "sudebnaya-ekspertiza-remonta" },
  { pattern: /судебн\p{L}* экспертиз\p{L}* (?:здани|конструкци)/u, slug: "sudebnaya-ekspertiza-konstruktsiy" },
  { pattern: /(?:стоимостн|оценочн)\p{L}*[ )]*экспертиз|оценочн\p{L}* \(стоимостн\p{L}*\)/u, slug: "stoimostnaya-ekspertiza" },
  { pattern: /товароведческ\p{L}* экспертиз/u, slug: "tovarovedcheskaya-ekspertiza" },
  { pattern: /подготов\p{L}*.{0,18}позиц\p{L}*.{0,22}суд/u, slug: "podgotovka-k-sudu" },
  { pattern: /обоснов\p{L}*.{0,24}досудебн\p{L}* претензи/u, slug: "dosudebnaya-pretenziya" },
  { pattern: /рецензи[яюией]|рецензирован/u, slug: "retsenzirovanie" },
  { pattern: /(?:провер|оспор)\p{L}*.{0,24}(?:расч[её]т|вывод)\p{L}*.{0,32}(?:сторон|оппонент)/u, slug: "proverka-raschetov" },
  { pattern: /(?:провер|свер)\p{L}*.{0,20}(?:смет|сметн\p{L}* документац)/u, slug: "proverka-smet" },
  { pattern: /соответств\p{L}*.{0,18}(?:работ\p{L}* )?(?:проект|чертеж)/u, slug: "sootvetstvie-proektu" },
  { pattern: /обследован\p{L}*.{0,16}конструкци/u, slug: "obsledovanie-konstruktsiy" },
  { pattern: /экспертиз\p{L}* ремонт\p{L}* квартир/u, slug: "ekspertiza-remonta-kvartiry" },
  { pattern: /экспертиз\p{L}* ремонт\p{L}*.{0,28}(?:дом|домов)/u, slug: "ekspertiza-remonta-doma" },
  { pattern: /строительно[-– ]техническ\p{L}* экспертиз/u, slug: "stroitelno-tehnicheskaya-ekspertiza" },
];
const appraisalReport = /отч[её]т.{0,10}(?:об оценке|о рыночной стоимости)/u;
const reviewingDocuments = /реценз|(?:провер|оспор).{0,30}(?:отч[её]т|расч[её]т|заключен)/u;
const propertyReference = /квартир|недвижимост|помещени|земельн|участок|участк|здани|оборудован|спецтехник|имуществ|актив|(?:^|\s)дом(?:а|е|ом)?(?:\s|[.,!?]|$)/u;
const servicePriceQuestion = /сколько (?:стоит|будет стоить)|стоимост[ьи].{0,12}(?:услуг[аи]|оценки|экспертизы)|сроки (?:работы|оценки|экспертизы)|цен[ауы].{0,12}услуг/u;
const priceAnswer = "Стоимость и сроки можно определить после знакомства с задачей и материалами.";
const factualQuestion = /что такое|чем отлича|какие документ|какие материал|в каком формат|электронн.{0,14}(?:формат|вид|подпис)|выезжа[её]те|как проходит осмотр/u;
const serviceInformation = /что проверяете|что входит|есть ли|(?:проводите|делаете|выполняете)(?: ли)?\s|расскажите (?:об? |про )/u;

const topics = {
  contact: /контакт|позвон|телефон|связаться|электронн.{0,10}почт|мессендж|ватсап|вотсап|whatsapp|telegram|телеграм|адрес офис/u,
  greeting: /^(?:здравствуйте|привет|добр(?:ый день|ое утро|ый вечер))[!. ]*$/u,
  price: /цен[ауы]|сколько|стоимост|стоит|срок|как долго|за какое время|тариф|прайс|когда будет/u,
  request: /заявк|перезвон|позвоните мне|свяжитесь|оставлю контакт|заказать|хочу|нуж[нед]|интересует|обратиться/u,
  report: /отч[её]т|заключен|документ|разниц|отлич/u,
  inspection: /осмотр|выезд|регио[нн]|приезжаете/u,
  electronic: /электронн.{0,14}(?:вид|формат|отч[её]т|подпис)|формат.{0,10}отч[её]т/u,
  services: /услуг|направлен|занимаетесь|что вы делаете/u,
  specific: /у меня|у нас|после|в мо[её]м|в нашем|если|через суд|сво[юей]|наследств|ипотек|оспор/u,
};

export type WebQuestion = {
  service: string;
  page: string;
  link: string;
  relevant: boolean;
  wantsRequest: boolean;
  isQuestion: boolean;
  hasDetails: boolean;
  informational?: boolean;
  fallback: string;
  choices: Record<string, string>;
  clarification?: NeedContext;
  clarificationQuestion?: ContextualQuestion;
  goalSummary?: string;
  signal?: string;
};

export function questionForGuidance(guidance: NeedGuidance, pageSlug?: string, asksPrice = false): WebQuestion {
  const page = servicePages.find(({ slug }) => slug === pageSlug);
  const service = services.find(({ slug }) => slug === guidance.service);
  const matchedPage = servicePages.find(({ slug }) => slug === guidance.page) ?? (page?.formService === guidance.service ? page : undefined);
  const link = matchedPage ? `[${matchedPage.shortTitle}](/uslugi/${matchedPage.slug})`
    : service ? `[${service.title}](/uslugi/${service.slug})` : "";
  const leadAction = guidance.clarify ? "clarify" : "recommend";
  const answer = asksPrice ? `${priceAnswer} ${guidance.answer}` : guidance.answer;
  return {
    service: guidance.service, page: matchedPage?.slug ?? "", link,
    relevant: !guidance.outOfScope, informational: guidance.outOfScope, wantsRequest: false, hasDetails: !guidance.clarify && !guidance.outOfScope, isQuestion: true,
    fallback: answer, choices: { [leadAction]: answer },
    clarification: guidance.clarify ? guidance.context : undefined, signal: guidance.signal,
  };
}

export function understandWebQuestion(text: string, source?: string | null, previous?: { service: string; page: string; need?: NeedContext; described?: boolean }): WebQuestion {
  const lower = text.toLowerCase();
  const named = namedServices.find(({ pattern }) => pattern.test(lower));
  const namedPage = named && getServicePage(named.slug);
  const subject = subjects.find(({ pattern }) => pattern.test(lower));
  const page = namedPage ?? servicePages.find(({ slug }) => slug === subject?.slug);
  const wantsRequest = topics.request.test(lower);
  const informational = factualQuestion.test(lower) || Boolean(namedPage && serviceInformation.test(lower) && !wantsRequest) ||
    (topics.contact.test(lower) && !wantsRequest);
  // Сам объект и ссылка, с которой начался чат, ещё не указывают, какой результат нужен.
  const askForGoal = !informational && !previous?.described && Boolean(page || propertyReference.test(lower));
  const isReview = reviewingDocuments.test(lower);
  if (!isReview && (appraisalReport.test(lower) || (namedPage?.slug === "stoimostnaya-ekspertiza" && /для (?:банк|ипотек|залог|сделк|нотариус)|наследств/u.test(lower)))) {
    return questionForGuidance(recommendWebNeed("market_value"));
  }
  const guidance = namedPage || isReview ? undefined : understandWebNeed(lower, previous?.need, askForGoal);
  if (guidance) return questionForGuidance(guidance, page?.slug, servicePriceQuestion.test(lower));
  const directService = /судебн|определени.{0,12}суда/u.test(lower) ? "sudebnaya-ekspertiza"
    : (isReview || /исследован|внесудеб|претензи/u.test(lower)) ? "ekspertnye-issledovaniya" : "";
  const explicitService = namedPage?.formService || directService || page?.formService || (/экспертиз|товаровед/u.test(lower) ? "sudebnaya-ekspertiza" : "");
  const sourcePage = servicePages.find(({ slug }) => slug === previous?.page || source === `/uslugi/${slug}`);
  const service = services.find(({ slug }) => slug === (explicitService || previous?.service || sourcePage?.formService || source?.split("/")[2]));
  const relevantPage = [page, sourcePage].find((candidate) => candidate && (
    candidate.formService === service?.slug ||
    (candidate.slug === previous?.page && service?.slug === previous.service)
  ));
  const choices: Record<string, string> = {};
  const isQuestion = /\?|^(?:как|где|что|какие|можно|есть ли|расскажите|подскажите|делаете|проводите)(?:\s|$)/u.test(lower);
  const hasDetails = !informational && Boolean(page || ((explicitService || previous?.service) && topics.specific.test(lower)));
  let link = relevantPage ? `[${relevantPage.shortTitle}](/uslugi/${relevantPage.slug})`
    : service ? `[${service.title}](/uslugi/${service.slug})` : serviceLink;
  let fallback = "";
  if (!text) {
    return { service: "", page: "", link, relevant: false, wantsRequest: false, hasDetails: false, isQuestion: false, fallback, choices };
  }
  if (namedPage ? servicePriceQuestion.test(lower) || /сколько|^цен[ауы]\s|как долго|за какое время/u.test(lower) : topics.price.test(lower)) {
    fallback = `${priceAnswer} Я помогу передать ваш вопрос специалистам в заявке.`;
    if (!service && !page) link = processLink;
  } else if (topics.contact.test(lower) && !wantsRequest) {
    fallback = contactDetails;
    link = contactLink;
  } else if (topics.electronic.test(lower)) {
    choices.electronic = "Форма передачи заключения специалиста согласуется в договоре. Судебному эксперту порядок направления документа определяет суд.";
    if (!service) link = processLink;
  } else if (topics.inspection.test(lower)) {
    choices.inspection = "Если по задаче нужен осмотр, «Интегро» может выехать в любой регион России.";
    if (!service) link = processLink;
  } else if (/(?:какие|какой перечень).{0,12}(?:документ|материал)/u.test(lower) && relevantPage) {
    choices.documents = `Обычно пригодятся следующие материалы: ${relevantPage.documents.items.slice(0, 3).join("; ")}. Список уточняется по задаче.`;
  } else if (namedPage && service) {
    const basis = namedPage.parent === "sudebnaya-ekspertiza" ? " Судебную экспертизу назначает суд." : "";
    choices.service = `${namedPage.shortTitle}. ${namedPage.summary}${basis}`;
  } else if (topics.report.test(lower) && isQuestion && !hasDetails) {
    choices.report = "Судебный эксперт готовит заключение по определению суда. Для исследования по обращению заказчика оформляется заключение специалиста.";
    if (!service) link = helperLink;
  } else if (hasDetails && !page) {
    fallback = "Чтобы понять, какой документ подойдёт в вашей ситуации, специалистам понадобятся детали. Я могу собрать их в заявку прямо здесь.";
    if (!service) link = helperLink;
  } else if (explicitService && service) {
    choices.service = relevantPage ? `${relevantPage.shortTitle}. ${relevantPage.summary} На странице услуги указано, какие материалы пригодятся.` : service.summary;
  } else if (topics.services.test(lower)) {
    choices.services = `«Интегро» проводит судебные экспертизы и экспертные исследования. Основное направление — строительство и недвижимость. Расскажите, какой вопрос нужно решить.`;
    link = serviceLink;
  } else if (topics.greeting.test(lower)) {
    fallback = "Здравствуйте! Расскажите, с чем вы обратились. Помогу разобраться и при необходимости оформлю заявку прямо в чате.";
    link = "";
  } else if (isQuestion && !wantsRequest) {
    fallback = "Подскажите, вопрос связан с судебной экспертизой или экспертным исследованием? Если расскажете о ситуации, смогу сориентировать вас по услугам.";
    link = serviceLink;
  } else {
    link = "";
  }
  if (!namedPage && !informational && Object.keys(choices).length && service) {
    choices.result = service.result.text;
  }
  return {
    service: service?.slug ?? "", page: relevantPage?.slug ?? "",
    relevant: !informational && Boolean(explicitService || topics.price.test(lower) || topics.report.test(lower) || topics.inspection.test(lower) || hasDetails),
    wantsRequest: !informational && wantsRequest, informational, hasDetails, isQuestion, link, fallback, choices,
  };
}

export function localWebAnswer(question: WebQuestion, selected = question.fallback || Object.values(question.choices)[0] || ""): string {
  return [selected, question.link].filter(Boolean).join("\n\n");
}

export async function answerWebQuestion(question: WebQuestion): Promise<string> {
  const entries = Object.entries(question.choices);
  let answer = question.fallback || entries[0]?.[1] || "";
  if (entries.length) {
    try {
      const options = entries.map(([code, value]) => `${code}: ${value}`).join("\n");
      // GigaChat получает только готовые сведения сайта и коды тем, без текста переписки.
      const context = [
        question.signal && `Ситуация: ${question.signal}.`,
        question.service && `Подходящее направление подтверждено по описанию задачи: ${question.service}.`,
        question.page && `Страница по теме обращения: /uslugi/${question.page}.`,
        question.clarification ? "Цель клиента ещё не ясна. Сначала запросите уточнение." : "",
        `Допустимые варианты: ${Object.keys(question.choices).join(", ")}. Основной вариант: ${entries[0]![0]}.`,
      ].filter(Boolean).join("\n");
      const code = await selectGigaChatAnswer(options, context);
      if (code && Object.hasOwn(question.choices, code)) answer = question.choices[code]!;
    } catch {
      console.warn("[webchat] GigaChat unavailable");
    }
  }
  return localWebAnswer(question, answer);
}
