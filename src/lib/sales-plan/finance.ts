export const financeSections = [
  { id: "overview", label: "Обзор" },
  { id: "plan", label: "План выручки" },
  { id: "expenses", label: "Расходы" },
  { id: "history", label: "Динамика" },
  { id: "directions", label: "Направления" },
] as const;

export type FinanceSection = (typeof financeSections)[number]["id"];

export function financeUrl(period: string, view: FinanceSection, page = 1) {
  const params = new URLSearchParams({ period });
  if (view !== "overview") params.set("view", view);
  if (view === "expenses" && page > 1) params.set("page", String(page));
  return `/admin/plan-prodazh?${params}`;
}

export function margin(revenue: number | null, expenses: number) {
  if (revenue === null) return { amount: null, percent: null };
  const amount = (Math.round(revenue * 100) - Math.round(expenses * 100)) / 100;
  return { amount, percent: revenue > 0 ? (amount / revenue) * 100 : null };
}
