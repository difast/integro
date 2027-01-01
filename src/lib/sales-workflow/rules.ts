import type { RequestStage } from "@/lib/requests/funnel";

export const salesStages = {
  new: "Новая",
  contact: "Контакт",
  qualification: "Квалификация",
  documents: "Ожидание документов",
  expert: "Проверка экспертом",
  proposal_ready: "КП подготовлено",
  proposal_sent: "КП отправлено",
  negotiation: "Переговоры",
  contract: "Договор / счёт",
  payment: "Ожидание оплаты",
  won: "Выиграна",
  lost: "Проиграна",
  deferred: "Отложена",
} as const;
export type SalesStage = keyof typeof salesStages;

export const legacyStage: Record<SalesStage, RequestStage> = {
  new: "request", contact: "request", qualification: "request", documents: "request", expert: "request",
  proposal_ready: "negotiation", proposal_sent: "negotiation", negotiation: "negotiation",
  contract: "priced", payment: "priced", won: "won", lost: "lost", deferred: "request",
};
export const salesFromLegacy: Record<RequestStage, SalesStage> = {
  request: "new", no_answer: "new", negotiation: "negotiation", priced: "contract", won: "won", lost: "lost",
};

export const salesFields = {
  clientType: ["Тип клиента", 20],
  region: ["Регион", 160],
  object: ["Объект", 400],
  needed: ["Потребность", 1500],
  goal: ["Цель и получатель результата", 700],
  timing: ["Желаемые и процессуальные сроки", 500],
  court: ["Судебное дело и определение", 700],
  documents: ["Материалы и недостающие документы", 1600],
  access: ["Доступ, выезд и ограничения", 700],
  decision: ["Лицо, принимающее решение, и бюджет", 700],
  expert: ["Вывод эксперта о выполнимости, объёме и сроках", 1500],
  objections: ["Возражения и решение", 1000],
  approvals: ["Согласования цены, сроков и условий", 1000],
  contract: ["Договор / счёт и реквизиты документа", 500],
  startTerms: ["Условия начала работ и подтверждение их выполнения", 900],
  handoff: ["Ограничения, обещания, документы и сроки для координатора", 1800],
  source: ["Первичный источник, если уточнён", 250],
  campaign: ["Рекламная кампания", 160],
  advert: ["Идентификатор объявления", 100],
  utm: ["UTM-метки для ручной регистрации", 500],
} as const;
export type SalesDetails = Partial<Record<keyof typeof salesFields, string>>;

export const salesLoss = ["Цена", "Срок", "Конкурент", "Отказ от задачи", "Нет связи", "Вне компетенции", "Конфликт интересов", "Иное"] as const;
export const accountNames = { primary: "Руководитель", manager: "Менеджер" } as const;
export type SalesAccount = keyof typeof accountNames;
export const isSalesAccount = (value: unknown): value is SalesAccount => value === "primary" || value === "manager";
export const isSalesStage = (value: unknown): value is SalesStage => typeof value === "string" && Object.hasOwn(salesStages, value);
export const isClosedSale = (stage: SalesStage) => stage === "won" || stage === "lost";

const salesTransitions: Record<SalesStage, readonly SalesStage[]> = {
  new: ["contact", "qualification"],
  contact: ["qualification", "documents"],
  qualification: ["contact", "documents", "expert", "proposal_ready"],
  documents: ["qualification", "expert", "proposal_ready"],
  expert: ["documents", "proposal_ready"],
  proposal_ready: ["expert", "documents"],
  proposal_sent: ["proposal_ready", "negotiation", "contract"],
  negotiation: ["proposal_ready", "contract"],
  contract: ["negotiation", "payment", "won"],
  payment: ["contract", "won"],
  won: [],
  lost: [],
  deferred: ["new", "contact", "qualification", "documents", "expert", "proposal_ready", "negotiation", "contract", "payment"],
};

export function allowsSalesTransition(from: SalesStage, to: SalesStage): boolean {
  return from === to || (!isClosedSale(from) && (to === "lost" || to === "deferred" || salesTransitions[from].includes(to)));
}

export const taskKinds = {
  first: "Первый контакт", next: "Следующее действие", documents: "Напомнить о документах",
  followup: "Связаться после КП", callback: "Повторить звонок", deferred: "Вернуться к сделке",
  quote: "Подготовить КП", handoff: "Передать координатору",
} as const;
export type TaskKind = keyof typeof taskKinds;

export type StageData = {
  detail: SalesDetails; responsible: string | null; nextAt: Date | null; nextAction: string;
  firstContact: boolean; proposal: boolean; sentProposal: boolean; contractDate: string | null;
  amount: string | null; lossReason: string; lossComment: string; coordinator: string | null; noContact: boolean;
};

export function missingStageFields(stage: SalesStage, data: StageData): string[] {
  const result: string[] = [];
  const need = (value: unknown, label: string) => { if (!value) result.push(label); };
  const d = data.detail;
  if (!isClosedSale(stage)) {
    need(data.responsible, "ответственный");
    if (!data.noContact) {
      need(data.nextAt, "срок следующего действия");
      need(data.nextAction, "следующее действие");
    }
  }
  switch (stage) {
    case "contact": need(data.firstContact, "попытка и результат контакта"); break;
    case "qualification":
      need(d.needed, "потребность"); need(d.region, "регион"); need(d.goal, "цель"); need(d.timing, "сроки"); break;
    case "documents": need(d.documents, "список недостающих материалов"); break;
    case "expert": need(d.expert, "заключение о выполнимости, составе и сроках"); break;
    case "proposal_ready": need(data.proposal, "версия КП"); need(d.approvals, "проверка и согласование КП"); break;
    case "proposal_sent": need(data.sentProposal, "отметка об отправке версии КП"); break;
    case "negotiation": need(d.objections, "возражения и решение"); break;
    case "contract":
    case "payment":
      need(d.contract, "договор или счёт"); need(d.approvals, "согласованные условия"); break;
    case "won":
      need(d.contract, "договор");
      need(data.contractDate, "дата договора в карточке заявки");
      need(data.amount, "сумма сделки в карточке заявки");
      need(d.startTerms, "подтверждение условий начала работ");
      need(data.coordinator, "координатор");
      need(d.handoff, "данные для передачи"); break;
    case "lost":
      need(data.lossReason, "причина отказа"); need(data.lossComment, "комментарий об отказе"); break;
  }
  return result;
}
