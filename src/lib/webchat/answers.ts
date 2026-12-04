import "server-only";
import { company } from "@/config/company";
import { services } from "@/config/services";
import { selectGigaChatAnswer } from "./gigachat";

const requestAnswer = "Для этого вопроса лучше оставить заявку. Нажмите «Оставить заявку» и кратко опишите задачу в форме.";
const { phone, email } = company.contacts;
const contactDetails = [phone && `Телефон: ${phone}.`, email && `Почта: ${email}.`].filter(Boolean).join(" ");
const answers = new Map<string, string>([
  ["request", requestAnswer],
  ["application", "Нажмите «Оставить заявку». В форме опишите задачу, укажите, как к вам обращаться, и оставьте телефон или электронную почту. Если нужно, приложите материалы."],
  ["contacts", `${contactDetails} Все способы связи есть на странице «Контакты».`.trim()],
  ["services", `Направления работы «Интегро» — ${services.map((service) => service.shortTitle.toLowerCase()).join(", ")}.`],
  ...services.map((service): [string, string] => [service.slug, service.summary]),
  ["report", "По результатам оценки готовится отчёт об оценке. Заключение эксперта готовится по определению суда в рамках судебного дела."],
  ["inspection", "Необходимость осмотра зависит от задачи и характера объекта. Компания выезжает на осмотр в любой регион России."],
  ["electronic", "Отчёт об оценке может быть оформлен в электронном виде и подписан электронной подписью."],
  ["objects", "Интегро оценивает недвижимость, транспорт, машины и оборудование, бизнес и доли, имущественные права и ущерб имуществу."],
  ["greeting", "Здравствуйте! Могу рассказать об услугах «Интегро» и подсказать, как оставить заявку или связаться с компанией."],
]);

// Наружу отправляются только фиксированные темы. Свободный текст, история и данные сессии остаются на сайте.
const signals: [RegExp, string][] = [
  [/^(привет|здравствуй|добр)/, "приветствие"],
  [/^(контакт|позвон|телефон|связ|почт|мессендж|ватсап|вотсап|whatsapp|telegram|телеграм|max|адрес)/, "контакты"],
  [/^(заявк|обращен|подать|отправ|заказ)/, "заявка"],
  [/^(услуг|направлен|занима)/, "услуги"],
  [/^(оценк|оценить|оценоч)/, "оценка"],
  [/^(суд|ходатай|назнач)/, "судебная"],
  [/^экспертиз/, "экспертиза"],
  [/^(исследован|внесудеб|специалист)/, "экспертное исследование"],
  [/^(отч[её]т|заключен|документ|разниц|отлич)/, "результат работы"],
  [/^(осмотр|выезд|регион|город)/, "осмотр и география"],
  [/^(электрон|формат|подпис)/, "электронный отчёт"],
  [/^(объект|квартир|недвиж|бизнес|дол[яиюей]|транспорт|авто|машин|оборуд|ущерб|залив)/, "объекты оценки"],
];
const individualCase = /\d|\b[\w.+-]+@[\w.-]+|(?<!\p{L})(?:мо[йяеи]|мне|у меня|у нас|наш\p{L}*|если|после|сколько|когда|цен\p{L}*|стоимост\p{L}*|сто[ия]\p{L}*|тариф\p{L}*|срок\p{L}*|срочн\p{L}*|договор\p{L}*|гарант\p{L}*|жалоб\p{L}*|иск(?:а|у|ом|е|и|ов)?|выигра\p{L}*)(?!\p{L})/iu;

export async function answerWebChat(text: string): Promise<string> {
  if (text.length > 220 || individualCase.test(text)) return requestAnswer;
  const words = text.toLowerCase().match(/[а-яёa-z]+/g) ?? [];
  const topics = [...new Set(signals.filter(([pattern]) => words.some((word) => pattern.test(word))).map(([, topic]) => topic))];
  if (!topics.length) return requestAnswer;

  try {
    const options = [...answers].map(([code, answer]) => `${code}: ${answer}`).join("\n");
    const code = await selectGigaChatAnswer(options, topics.join(", "));
    return (code && answers.get(code)) || requestAnswer;
  } catch {
    console.warn("[webchat] GigaChat unavailable");
    return `Автоматический ответ сейчас недоступен. ${requestAnswer}`;
  }
}
