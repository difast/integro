import { describe, expect, it } from "vitest";
import { calculatedAmount, evaluateFormula, insuranceForMonth, type TaxSettings } from "@/lib/tax-calendar/calculation";
import { taxPaymentTotal, taxPeriodLabel, taxStatus } from "@/lib/tax-calendar/model";

const settings: TaxSettings = {
  basis: "Проверенные параметры для теста", revision: 1, formulas: {},
  rates: { usn_rate: 0.06, deduction_fraction: 0.5, mrot: 27093, insurance_rate: 0.3, excess_rate: 0.151, insurance_limit: 2979000 },
};

describe("налоговый расчёт", () => {
  it("применяет нарастающую базу УСН, лимит вычета и предыдущие авансы", () => {
    const amounts = { income: 1_000_000, deductions: 45_000, advances: 8_000 };
    expect(calculatedAmount("usn_due", "2026-Q4", amounts, settings)).toBe(22_000);
    expect(calculatedAmount("usn_due", "2026-Q4", amounts, { ...settings, basis: null })).toBeNull();
    expect(calculatedAmount("usn_due", "2026-Q4", { income: 0, advances: 0 }, settings)).toBeNull();
    expect(calculatedAmount("usn_due", "2026-Q4", { income: 0, advances: 0, deductions: 0 }, settings)).toBe(0);
  });

  it("учитывает предельную базу на человека и пропорциональный минимум директора", () => {
    const people = [
      { ytd: 2_970_000, base: 5000, directorDays: 15 },
      { ytd: 0, base: 10_000, directorDays: null },
    ];
    expect(insuranceForMonth("2026-09", people, settings.rates)).toBe(6386.52);
    expect(insuranceForMonth("2026-09", people, { ...settings.rates, mrot: null })).toBeNull();
    expect(insuranceForMonth("2026-09", [], settings.rates)).toBeNull();
  });

  it("поддерживает только арифметику с известными переменными", () => {
    expect(evaluateFormula("max(0, income * usn_rate - 5)", { income: 300, usn_rate: 0.06 })).toBe(13);
    expect(evaluateFormula("0 / income", { income: 0 })).toBeNull();
    expect(() => evaluateFormula("globalThis.process", {})).toThrow();
  });
});

describe("проверка исполнения", () => {
  const event = { applicability: "applies", execution: "open", deadline_source: "НК", due: "2026-12-25", checked_on: "2026-12-24" };
  it("прошедшая дата сама по себе не делает обязательство просроченным", () => {
    expect(taxStatus(event, "2026-12-25")).toBe("expected");
    expect(taxStatus(event, "2026-12-26")).toBe("review");
    expect(taxStatus({ ...event, checked_on: "2026-12-26" }, "2026-12-26")).toBe("overdue");
    expect(taxStatus({ ...event, deadline_source: null }, "2026-12-25")).toBe("review");
    expect(taxStatus({ ...event, execution: "paid" }, "2026-12-26")).toBe("paid");
  });
});

describe("представление налогового календаря", () => {
  it("показывает месяцы, кварталы и интервалы НДФЛ без служебных кодов", () => {
    expect(taxPeriodLabel("2027-02")).toBe("Февраль 2027");
    expect(taxPeriodLabel("2027-Q4")).toBe("IV квартал 2027");
    expect(taxPeriodLabel("2027-02-23_end")).toBe("23–28 февраля 2027");
    expect(taxPeriodLabel("2028-02-23_end")).toBe("23–29 февраля 2028");
  });

  it("отличает отсутствие фактических платежей от подтверждённого нуля", () => {
    expect(taxPaymentTotal({ period: "2027-01", taxes: null, insurance: null, other: null })).toBeNull();
    expect(taxPaymentTotal({ period: "2027-01", taxes: 0, insurance: null, other: null })).toBe(0);
  });
});
