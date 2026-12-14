export type NeedContext = "fire" | "flood" | "collision" | "repair" | "damage" | "unclear";

export type NeedGoal = "market_value" | "damage_amount" | "research" | "court_order";

export type NeedGuidance = {
  context: NeedContext;
  service: string;
  page?: string;
  answer: string;
  clarify?: boolean;
  signal: string;
  outOfScope?: boolean;
};

const situations: { context: NeedContext; pattern: RegExp; question: string; signal: string }[] = [
  { context: "fire", pattern: /пожар|возгоран|загорел|сгорел|огон[ьёе]/u, signal: "повреждение после пожара",
    question: "Понимаю, что после пожара сложно разобраться, с чего начать. Вам нужно оценить размер ущерба, например для страховой или суда, или выяснить причину пожара и характер повреждений?" },
  { context: "flood", pattern: /залив|залил|затоп|протеч/u, signal: "повреждение после залива",
    question: "После залива задачи бывают разные. Вам нужно обосновать расходы на восстановление или нужно выяснить, откуда произошла протечка и какие повреждения она вызвала?" },
  { context: "collision", pattern: /дтп|авари[яиюей]|столкновени/u, signal: "повреждение автомобиля после ДТП",
    question: "Какой вопрос нужно решить — проверить состояние или дефекты товара, либо провести экспертизу, уже назначенную судом?" },
  { context: "repair", pattern: /дефект|трещин|брак.{0,20}ремонт|недодел|некачественн.{0,20}(?:работ|ремонт)|качеств.{0,12}ремонт/u,
    signal: "спор по строительству или ремонту",
    question: "Вам нужно зафиксировать дефекты и проверить качество работ или определить денежный размер ущерба и расходов на восстановление?" },
  { context: "damage", pattern: /пострада|поврежд[её]н|ущерб|разрушен/u, signal: "повреждение имущества",
    question: "Что вам нужно получить: оценку размера ущерба или заключение о том, почему и какие повреждения появились?" },
];

const uncertainty = /не знаю|не понимаю|не уверен|не определил|что (?:мне|нам) (?:конкретно )?нужн|с чего начать|не могу выбрать|что выбрать|что подойд[её]т/u;
const damage = /оцен(?:ить|к[ауеи]).{0,25}(?:ущерб|повреждени|убытк)|(?:размер|сумм[ауеы]|смет[ауеы]|расч[её]т).{0,18}(?:ущерб|убытк|расход|ремонт|восстановлен)|стоимост.{0,20}(?:ущерб|ремонт|восстановлен)|компенсаци|денежн/u;
const cause = /(?:причин|винов|откуда|обстоятельств)|характер.{0,12}поврежден|зафиксир.{0,16}(?:дефект|поврежден)|качеств.{0,15}(?:ремонт|работ)|дефект.{0,15}ремонт/u;
const market = /рыночн.{0,12}стоимост|наследств|нотариус|ипотек|для банк|для залог|продаж|купл[ия]|сделк|раздел.{0,12}имуществ/u;
const clearlyOrdered = /суд.{0,14}назначил[аи]?.{0,22}экспертиз|экспертиз.{0,20}назначен.{0,10}судом|по определению суда/u;
const confirmsCourtOrder = /^(?:суд (?:уже )?назначил[аи]?|(?:есть|имеется) определение(?: суда)?|определение (?:есть|на руках|получено))[.! ]*$/u;
const formalCourt = /судебн.{0,13}экспертиз|для суда|в суд|через суд/u;
const negatedNeed = /не (?:оценк|оценить|экспертиз|нужн[ао]? (?:оценк|экспертиз|выяснять|определять)|денежн|для (?:страховой|банка|суда)|причин)/u;

export function recommendWebNeed(goal: NeedGoal, context: NeedContext = "unclear"): NeedGuidance {
  const signal = situations.find((situation) => situation.context === context)?.signal ?? "задача клиента уточнена";
  const offer = (service: string, answer: string, page?: string): NeedGuidance => ({ context, service, page, answer, signal });
  switch (goal) {
    case "court_order":
      return offer("sudebnaya-ekspertiza", "Если суд уже назначил экспертизу, ориентир — вопросы, указанные в определении суда. Подойдёт направление судебной экспертизы.");
    case "damage_amount":
      return context === "collision"
        ? { ...offer("", "Определение стоимости автомобиля или его ремонта после ДТП не входит в заявленные услуги «Интегро». Если суд поставил товароведческие вопросы, можно уточнить возможность исследования по предмету дела."), outOfScope: true }
        : offer("ekspertnye-issledovaniya", "Вопрос о расходах на восстановление недвижимости или устранение строительных дефектов можно рассмотреть в рамках экспертного исследования. Специалист уточнит возможность расчёта по материалам.");
    case "research":
      if (context === "collision") {
        return { ...offer("", "Установление причин ДТП не входит в заявленные услуги «Интегро». По товароведческим вопросам можно уточнить возможность исследования конкретного товара."), outOfScope: true };
      }
      if (context === "repair" || context === "flood") {
        return offer("ekspertnye-issledovaniya", context === "flood" ? "Для выяснения причин протечки и характера повреждений подходит строительно-техническое исследование." : "Для проверки качества ремонта и фиксации дефектов подходит строительно-техническое исследование.", "stroitelno-tehnicheskaya-ekspertiza");
      }
      return offer("ekspertnye-issledovaniya", "Если нужно разобраться в причинах и повреждениях, вам пригодится экспертное исследование. Возможность провести его по вашей ситуации специалисты уточнят по материалам.");
    case "market_value":
      return { ...offer("", "«Интегро» проводит стоимостную экспертизу строительных объектов и недвижимости по определению суда. Самостоятельные отчёты об оценке для банка, нотариуса или сделок компания не оформляет."), outOfScope: true };
  }
}

export function understandWebNeed(text: string, previous?: NeedContext, askForGoal = false): NeedGuidance | undefined {
  const current = situations.find(({ pattern }) => pattern.test(text));
  const earlier = situations.find(({ context }) => context === previous);
  const scenario = current?.context === "damage" ? earlier ?? current : current ?? earlier;
  const context = scenario?.context ?? "unclear";
  const signal = scenario?.signal ?? "услуга пока не определена";
  const court = (clearlyOrdered.test(text) || (previous && confirmsCourtOrder.test(text))) && !/нет|не назнач|без определ/u.test(text);
  const ambiguousExpertise = /экспертиз/u.test(text) && !/судебн|внесудеб|строительно-техническ/u.test(text);
  if (!text || (!scenario && previous !== "unclear" && !court && !ambiguousExpertise && !askForGoal && !uncertainty.test(text))) return undefined;

  const reason = cause.test(text);
  const valuation = market.test(text);
  const amount = damage.test(text) || /^(?:ущерб|сумм[ау]|сколько потерял[аи]?)[.!? ]*$/u.test(text) ||
    (!reason && !valuation && /страхов/u.test(text));
  const goals = Number(amount) + Number(reason) + Number(valuation);
  const clarify = (answer: string): NeedGuidance => ({ context, service: "", answer, clarify: true, signal });
  if (court) return recommendWebNeed("court_order", context);
  if (goals > 1 || negatedNeed.test(text)) {
    return clarify("В вашем сообщении есть несколько возможных задач. Что нужно получить в первую очередь: денежную оценку, заключение о причинах и повреждениях или экспертизу, уже назначенную судом?");
  }
  if (amount) return recommendWebNeed("damage_amount", context);
  if (reason) return recommendWebNeed("research", context);
  if (valuation) return recommendWebNeed("market_value", context);
  if (/не назначал|не назначил|нет определени|без определени/u.test(text)) {
    return clarify("Если экспертиза пока не назначена, уточните, какие материалы вы хотите подготовить для суда: денежную оценку ущерба или заключение о причинах и повреждениях?");
  }
  if (formalCourt.test(text) && !uncertainty.test(text)) {
    return clarify("Суд уже вынес определение о назначении экспертизы, или вы сами готовите материалы для обращения в суд?");
  }
  if (!current && !uncertainty.test(text) && /^(?:как связаться|какие контакты|контакты|телефон|почта|привет|здравствуйте)/u.test(text)) return undefined;
  return clarify(scenario?.question ?? "Чтобы предложить подходящую услугу, уточните, какой результат вам нужен: обосновать требования по строительному спору, разобраться в причинах и дефектах либо провести экспертизу по определению суда?");
}
