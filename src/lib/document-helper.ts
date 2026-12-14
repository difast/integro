/**
 * Помощник «Какой документ мне нужен?» — прозрачные правила без ИИ и внешних сервисов.
 *
 * На входе четыре ответа, на выходе — предварительная рекомендация: заключение специалиста, судебная экспертиза
 * или консультация. Рекомендация не является
 * юридическим заключением и не гарантирует правильный выбор документа.
 */

export type Purpose = "value" | "damage" | "technical" | "court" | "unsure";
export type CaseStatus = "in-court" | "none" | "planning" | "unsure";
export type UserType = "self" | "lawyer" | "court" | "organization" | "unknown";
export type ObjectType = "realty" | "business" | "flood" | "car" | "construction" | "other";

export type Answers = {
  purpose?: Purpose;
  caseStatus?: CaseStatus;
  user?: UserType;
  object?: ObjectType;
};

export type ResultKind = "specialist" | "court" | "consult";

type Option<T extends string> = { value: T; label: string };

export const purposeOptions: Option<Purpose>[] = [
  { value: "value", label: "Обосновать стоимость недвижимости или строительных работ" },
  { value: "damage", label: "Подтвердить размер ущерба" },
  { value: "technical", label: "Разобраться в техническом состоянии объекта или качестве работ" },
  { value: "court", label: "Представить доказательства или получить ответы на специальные вопросы в судебном споре" },
  { value: "unsure", label: "Другая задача / пока не уверен" },
];

export const caseOptions: Option<CaseStatus>[] = [
  { value: "in-court", label: "Да, дело уже рассматривается судом" },
  { value: "none", label: "Судебного дела пока нет" },
  { value: "planning", label: "Планирую обращаться в суд, но дело ещё не возбуждено" },
  { value: "unsure", label: "Не уверен, нужно ли обращаться в суд" },
];

export const userOptions: Option<UserType>[] = [
  { value: "self", label: "Я сам или моя организация" },
  { value: "lawyer", label: "Юрист, адвокат или представитель" },
  { value: "court", label: "Суд — документ нужен в рамках судебного дела" },
  { value: "organization", label: "Страховая компания, банк, государственный орган или другая организация" },
  { value: "unknown", label: "Пока не знаю" },
];

const objectLabels: Record<ObjectType, string> = {
  realty: "Квартира или другая недвижимость",
  business: "Документы, расчёты или выводы другой стороны",
  flood: "Ущерб от залива или другого повреждения",
  car: "Товар, изделие или оборудование",
  construction: "Строительство, ремонт или качество работ",
  other: "Другой объект",
};

/** Последний вопрос подстраивается под цель: показываются только подходящие варианты. */
export function objectOptions(purpose: Purpose | undefined): Option<ObjectType>[] {
  const byPurpose: Record<Purpose, ObjectType[]> = {
    value: ["realty", "construction", "other"],
    damage: ["flood", "realty", "car", "construction", "other"],
    technical: ["construction", "flood", "realty", "car", "other"],
    court: ["realty", "business", "flood", "car", "construction", "other"],
    unsure: ["realty", "business", "flood", "car", "construction", "other"],
  };
  const list = purpose ? byPurpose[purpose] : byPurpose.unsure;
  return list.map((value) => ({ value, label: objectLabels[value] }));
}

export type Step = {
  key: keyof Answers;
  title: string;
  hint?: string;
  options: (answers: Answers) => Option<string>[];
};

export const steps: Step[] = [
  { key: "purpose", title: "Для чего вам нужен документ?", options: () => purposeOptions },
  { key: "caseStatus", title: "Есть ли уже судебное дело?", options: () => caseOptions },
  { key: "user", title: "Кто будет использовать документ?", options: () => userOptions },
  {
    key: "object",
    title: "Какой объект или ситуация рассматривается?",
    hint: "Варианты подобраны с учётом цели из первого вопроса.",
    options: (answers) => objectOptions(answers.purpose),
  },
];

export type Recommendation = {
  kind: ResultKind;
  /** Код для передачи в форму заявки (контекст обращения) */
  code: string;
  title: string;
  /** Почему подходит — с учётом ответов */
  reasons: string[];
  /** Важные оговорки */
  notes: string[];
  /** Что подготовить */
  prepare: string[];
  /** Страница услуги */
  service: { href: string; label: string } | null;
  /** Ссылка на материалы для юристов */
  lawyers: boolean;
};

export const kindTitles: Record<Exclude<ResultKind, "consult">, string> = {
  specialist: "Заключение специалиста",
  court: "Судебная экспертиза",
};

/** Чем отличаются результаты — показывается на экране результата. */
export const kindExplanations: Record<Exclude<ResultKind, "consult">, string> = {
  specialist:
    "Письменный анализ вопроса, требующего специальных знаний: технические выводы, исследование материалов, профессиональное мнение. Готовится по договору вне процедуры назначения экспертизы судом. Не равнозначно заключению судебного эксперта: суд оценивает его наряду с другими доказательствами.",
  court:
    "Назначается судом определением в рамках рассматриваемого дела. Сторона может заявить ходатайство, предложить вопросы и экспертную организацию, но решение о назначении, круг вопросов и выбор эксперта определяет суд. Организация не назначает экспертизу самостоятельно.",
};

const serviceLabels: Record<string, string> = {
  "ekspertnye-issledovaniya": "Экспертные исследования",
  "sudebnaya-ekspertiza": "Судебная экспертиза",
};

function service(slug: string) {
  return { href: `/uslugi/${slug}`, label: serviceLabels[slug] ?? slug };
}

const prepareByObject: Record<ObjectType, string[]> = {
  realty: ["Адрес и основные характеристики объекта", "Документы о праве на объект (выписка ЕГРН или иные)", "Технический или кадастровый паспорт, если есть"],
  business: ["Документ другой стороны со всеми приложениями", "Исходные материалы и расчёты", "Что вызывает сомнения и какие вопросы нужно проверить"],
  flood: ["Фото и видео повреждений с датой съёмки", "Акт о заливе, если составлялся", "Перечень повреждённой отделки и имущества"],
  car: ["Наименование, марка или модель товара", "Документы о покупке и технические характеристики, если есть", "Фотографии товара и выявленных дефектов"],
  construction: ["Договор подряда, смета, проектная документация", "Акты выполненных работ", "Фото дефектов и переписка с подрядчиком"],
  other: ["Описание объекта и ситуации", "Имеющиеся документы об объекте", "Чего вы хотите добиться с помощью документа"],
};

const purposePhrase: Record<Purpose, string> = {
  value: "вам нужно обосновать стоимость недвижимости или работ",
  damage: "вам нужно подтвердить размер ущерба",
  technical: "вам нужны выводы о техническом состоянии или качестве работ",
  court: "вам нужны ответы на специальные вопросы для спора",
  unsure: "задача пока не определена",
};

function consult(reason: string, answers: Answers): Recommendation {
  return {
    kind: "consult",
    code: "konsultaciya",
    title: "Нужна консультация",
    reasons: [reason],
    notes: [
      "Опишите ситуацию в заявке своими словами — после предварительного анализа мы подскажем, какой документ может подойти и возможно ли решить задачу.",
    ],
    prepare: answers.object ? prepareByObject[answers.object] : prepareByObject.other,
    service: null,
    lawyers: answers.user === "lawyer",
  };
}

/** Все ли ответы даны. */
export function isComplete(answers: Answers): answers is Required<Answers> {
  return Boolean(answers.purpose && answers.caseStatus && answers.user && answers.object);
}

/**
 * Основное правило выбора. Порядок проверок важен: сначала противоречия и
 * неопределённость, затем судебный контекст, затем внесудебные задачи.
 */
export function recommend(answers: Required<Answers>): Recommendation {
  const { purpose, caseStatus, user, object } = answers;
  const courtCase = caseStatus === "in-court";
  const lawyers = user === "lawyer" || courtCase || caseStatus === "planning";

  // 1. Противоречие: документ «для суда», но дела нет и не планируется.
  if (user === "court" && (caseStatus === "none" || caseStatus === "unsure")) {
    return consult(
      "Вы указали, что документ нужен суду, но судебного дела пока нет. Судебная экспертиза назначается только в рамках рассматриваемого дела, поэтому по этим ответам нельзя сделать обоснованный вывод.",
      answers,
    );
  }

  // 2. Задача не определена.
  if (purpose === "unsure") {
    return consult("Задача пока не определена — по ответам нельзя обоснованно выбрать документ.", answers);
  }

  // 3. Неочевидные сочетания объекта и задачи.
  if (purpose === "value" && object !== "realty" && object !== "construction") {
    return consult("Нужно уточнить объект и задачу. Стоимостные вопросы рассматриваются в связи со строительством и недвижимостью.", answers);
  }
  if (purpose === "technical" && (object === "business" || object === "other")) {
    return consult(
      object === "business"
        ? "Уточните, какие выводы или документы нужно проверить и какие вопросы требуют специальных знаний."
        : "Для этого объекта нужно уточнить, какие именно технические вопросы требуется решить и входят ли они в компетенцию организации.",
      answers,
    );
  }
  if (purpose === "damage" && (object === "other" || object === "business")) {
    return consult("Определение ущерба для этого объекта требует уточнения задачи: от неё зависят исходные данные и вид работы.", answers);
  }

  // 4. Дело уже рассматривается судом.
  if (courtCase) {
    return {
      kind: "court",
      code: "ekspertiza",
      title: kindTitles.court,
      reasons: [
        "Спор уже рассматривается судом, и " + purposePhrase[purpose] + ".",
        "Если для ответа нужны специальные знания, сторона может заявить ходатайство о назначении экспертизы, предложить вопросы и экспертную организацию.",
      ],
      notes: [
        "Решение о назначении экспертизы, окончательный круг вопросов и выбор эксперта принимает суд.",
        "До назначения экспертизы можно уточнить у нас, возможно ли исследование, какие материалы нужны, каковы сроки и стоимость, — эти сведения обычно прикладывают к ходатайству.",
        "Сторона также может представить подготовленное по договору заключение специалиста. Суд оценит его наряду с другими доказательствами.",
      ],
      prepare: ["Номер дела и наименование суда", "Предмет спора и вопросы, которые требуют специальных знаний", ...prepareByObject[object].slice(0, 2)],
      service: service("sudebnaya-ekspertiza"),
      lawyers: true,
    };
  }

  // 5. Внесудебные задачи (дела нет, планируется или вопрос открыт).
  const noCaseNote =
    caseStatus === "planning" || user === "court"
      ? "Если дело будет возбуждено и понадобятся специальные знания, суд может назначить судебную экспертизу — документ, подготовленный до суда, её не заменяет, но помогает оценить позицию."
      : "Судебная экспертиза назначается только в рамках судебного дела, поэтому сейчас она не единственный и не основной вариант.";

  return {
    kind: "specialist",
    code: "zaklyuchenie",
    title: kindTitles.specialist,
    reasons: [
      purpose === "technical"
        ? "Вам нужны технические выводы о состоянии объекта, качестве работ или характере повреждений."
        : purpose === "value" || purpose === "damage"
          ? "Стоимостные расчёты в рамках строительного или имущественного спора можно обсудить в составе экспертного исследования. На предварительном этапе уточняются вопросы, материалы и границы работы."
          : "Ответы на специальные вопросы могут помочь обосновать претензию, проверить выводы другой стороны или подготовить позицию к суду.",
      "Заключение специалиста готовится по договору с заказчиком. Конкретный вид документа зависит от вопросов и процессуального контекста.",
    ],
    notes: [
      "Заключение специалиста не равнозначно заключению судебного эксперта: в суде оно оценивается наряду с другими доказательствами.",
      noCaseNote,
    ],
    prepare: prepareByObject[object],
    service: service("ekspertnye-issledovaniya"),
    lawyers,
  };
}

/** Ссылка на форму заявки с контекстом рекомендации (без персональных данных). */
export function requestHref(rec: Recommendation, answers: Required<Answers>): string {
  const usluga =
    rec.kind === "court" ? "sudebnaya-ekspertiza" : rec.service ? rec.service.href.replace("/uslugi/", "") : "";
  const params = new URLSearchParams();
  if (usluga) params.set("usluga", usluga);
  params.set("rekomendaciya", rec.code);
  params.set("obekt", answers.object);
  return `/kontakty?${params.toString()}#zayavka`;
}

export const objectCodes = Object.keys(objectLabels) as ObjectType[];
export { objectLabels };
