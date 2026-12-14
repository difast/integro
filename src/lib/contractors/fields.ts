export const contractorFields = {
  name: { label: "ФИО", limit: 160 },
  specialty: { label: "Специализация", limit: 200 },
  city: { label: "Город и регионы работы", limit: 160 },
  organization: { label: "Организация", limit: 160 },
  phone: { label: "Телефон", limit: 40 },
  email: { label: "Электронная почта", limit: 120 },
  messenger: { label: "Мессенджер или другой контакт", limit: 200 },
  qualifications: { label: "Квалификация и опыт", limit: 2000 },
  terms: { label: "Условия работы и ставки", limit: 2000 },
  notes: { label: "Внутренние заметки", limit: 5000 },
} as const;

export type ContractorFields = Record<keyof typeof contractorFields, string>;
export type Contractor = ContractorFields & { id: string; archived: boolean; version: number };

export const contractorGroups = [
  { label: "Профиль", fields: ["name", "specialty", "city", "organization"] },
  { label: "Контакты", fields: ["phone", "email", "messenger"] },
  { label: "Опыт и сотрудничество", fields: ["qualifications", "terms", "notes"] },
] as const;
