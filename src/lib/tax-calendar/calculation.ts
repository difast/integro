export const inputFields = {
  income: "Доходы по УСН нарастающим итогом, ₽",
  deductions: "Допустимый вычет нарастающим итогом, ₽",
  advances: "Ранее исчисленные авансы за год, ₽",
  withheld: "Фактически удержанный НДФЛ за период, ₽",
  injury_base: "Облагаемая база по травматизму, ₽",
  vat_installment: "Сумма конкретного платежа по декларации НДС, ₽",
  confirmed_amount: "Сумма по подтверждённому расчёту, ₽",
} as const;
export const rateFields = {
  usn_rate: ["Ставка УСН", 1],
  deduction_fraction: ["Предельная доля вычета УСН", 1],
  mrot: ["Федеральный МРОТ, ₽", 1_000_000],
  insurance_limit: ["Единая предельная база на физлицо, ₽", 100_000_000],
  insurance_rate: ["Тариф взносов в пределах базы", 1],
  excess_rate: ["Тариф взносов сверх базы", 1],
  injury_rate: ["Тариф на травматизм", 1],
} as const;
export type TaxInputs = Partial<Record<keyof typeof inputFields, number>> & {
  people?: { ytd: number; base: number; directorDays: number | null }[];
};
export type TaxRates = Partial<Record<keyof typeof rateFields, number | null>>;
export const defaultFormulas = {
  usn_due: "max(0, income * usn_rate - min(deductions, income * usn_rate * deduction_fraction) - advances)",
  insurance_total: "insurance_total",
  ndfl_withheld: "withheld",
  injury: "injury_base * injury_rate",
  vat_installment: "vat_installment",
  manual: "confirmed_amount",
} as const;
export type FormulaName = keyof typeof defaultFormulas;
export type TaxSettings = { rates: TaxRates; formulas: Partial<Record<FormulaName, string>>; basis: string | null; revision: number };
export const formulaNames: Record<FormulaName, string> = {
  usn_due: "УСН «доходы»", insurance_total: "Страховые взносы", ndfl_withheld: "НДФЛ",
  injury: "Травматизм", vat_installment: "НДС", manual: "Ручное обязательство",
};
export const formulaDescription: Record<FormulaName, string> = {
  usn_due: "Налог с доходов с начала года за вычетом допустимых взносов и ранее начисленных авансов.",
  insurance_total: "Взносы рассчитываются по каждому человеку с учётом тарифа, предельной базы и МРОТ директора.",
  ndfl_withheld: "К уплате берётся НДФЛ, фактически удержанный за этот период.",
  injury: "Облагаемая база умножается на тариф по травматизму, установленный для компании.",
  vat_installment: "Сумма конкретного платежа берётся из декларации по НДС.",
  manual: "Сумма берётся из подтверждённого расчёта.",
};
export function formulaName(value: string | null): FormulaName | null {
  if (value === "injury_base * injury_rate") return "injury";
  return value && Object.hasOwn(defaultFormulas, value) ? value as FormulaName : null;
}

export const formulaVariables = [...Object.keys(inputFields), ...Object.keys(rateFields), "insurance_total"];
export const formulaVariableLabels: Record<string, string> = {
  ...inputFields,
  ...Object.fromEntries(Object.entries(rateFields).map(([key, [label]]) => [key, label])),
  insurance_total: "Взносы, рассчитанные по застрахованным лицам",
};

export function evaluateFormula(expression: string, values: Record<string, number | null | undefined>): number | null {
  if (expression.length > 350) throw new Error("Формула слишком длинная.");
  const tokens = expression.match(/\d+(?:\.\d+)?|[a-z_][a-z_0-9]*|[^\s]/g) ?? [];
  let index = 0;
  const take = (token: string) => tokens[index] === token && Boolean(++index);
  const expect = (token: string) => { if (!take(token)) throw new Error("Проверьте скобки и аргументы формулы."); };
  const combine = (left: number | null, right: number | null, op: string): number | null => {
    if (left === null || right === null) return null;
    if (op === "+") return left + right;
    if (op === "-") return left - right;
    if (op === "*") return left * right;
    if (op === "/") return right === 0 ? null : left / right;
    return op === "min" ? Math.min(left, right) : Math.max(left, right);
  };
  function atom(): number | null {
    if (take("-")) return combine(0, atom(), "-");
    if (take("(")) {
      const result = expressionValue();
      expect(")");
      return result;
    }
    const token = tokens[index++];
    if (token === "max" || token === "min") {
      expect("(");
      const left = expressionValue();
      expect(",");
      const right = expressionValue();
      expect(")");
      return combine(left, right, token);
    }
    if (token && /^\d/.test(token)) return Number(token);
    if (token && formulaVariables.includes(token)) return values[token] ?? null;
    throw new Error("В формуле есть неизвестная переменная или оператор.");
  }
  function series(next: () => number | null, operators: string[]): number | null {
    let result = next();
    while (operators.includes(tokens[index] ?? "")) {
      const op = tokens[index++]!;
      result = combine(result, next(), op);
    }
    return result;
  }
  function expressionValue() {
    return series(() => series(atom, ["*", "/"]), ["+", "-"]);
  }
  const result = expressionValue();
  if (index !== tokens.length) throw new Error("В формуле есть лишние символы.");
  return result !== null && Number.isFinite(result) && Math.abs(result) < 1e12 ? result : null;
}

export function insuranceForMonth(period: string, people: TaxInputs["people"], rates: TaxRates): number | null {
  if (!people?.length || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(period)) return null;
  const { insurance_limit: limit, insurance_rate: standard, excess_rate: excess, mrot } = rates;
  if (limit == null || standard == null || excess == null) return null;
  const days = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5)), 0)).getUTCDate();
  let kopecks = 0;
  for (const person of people) {
    let base = person.base;
    if (person.directorDays !== null) {
      if (person.directorDays > days || mrot == null) return null;
      base = Math.max(base, mrot * person.directorDays / days);
    }
    const cumulative = (amount: number) => Math.round((Math.min(amount, limit) * standard + Math.max(0, amount - limit) * excess) * 100);
    kopecks += cumulative(person.ytd + base) - cumulative(person.ytd);
  }
  return kopecks / 100;
}

export function calculatedAmount(formula: string | null, period: string, input: TaxInputs, settings: TaxSettings): number | null {
  const name = formulaName(formula);
  if (!name) return null;
  const rates = settings.basis ? settings.rates : {};
  const { people, ...amounts } = input;
  const insurance = insuranceForMonth(period, people, rates);
  const expression = settings.basis ? settings.formulas[name] ?? defaultFormulas[name] : defaultFormulas[name];
  const value = evaluateFormula(expression, { ...amounts, ...rates, insurance_total: insurance });
  return value === null || value < 0 ? null : Math.round(value * 100) / 100;
}
