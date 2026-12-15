import "server-only";
import { query } from "@/lib/db";
import calendar from "../../../docs/integro_tax_calendar_2026_2027.json";
import { calculatedAmount, formulaName, type TaxInputs, type TaxSettings } from "./calculation";
import { taxStatus, type TaxKind, type TaxPaymentMonth } from "./model";
import { supersededBasis, supersededReport } from "./sources";

export type TaxEvent = {
  id: string; code: string; period: string; kind: TaxKind; agency: string; condition: string;
  title: string | null; formula: string | null; source_note: string | null; source_amount: string | null;
  source_due: string; due_override: string | null; due: string; deadline_source: string | null;
  applicability: "unknown" | "applies" | "excluded"; execution: "unknown" | "open" | "paid" | "filed";
  execution_evidence: string | null; checked_on: string | null; executed_on: string | null;
  plan_amount: string | null; actual_amount: string | null; debt_amount: string | null;
  inputs: TaxInputs; revision: number; actor: string | null;
};

export const importMetadata = { asOf: calendar.as_of, count: new Set(calendar.events.map(event => event.id)).size };

export async function importTaxCalendar() {
  const events = [...new Map(calendar.events.map(event => [event.id, event])).values()].map(event => {
    if (!event.period.startsWith("2027")) return event;
    if (event.code === "injury_payment") return { ...event, agency: "ФНС", note: "С 2027 года уплата администрируется ФНС. Тариф и класс профриска подтверждает СФР." };
    if (event.code === "efs1_section2") return { ...event, condition: supersededReport, note: supersededBasis };
    if (event.code === "rsv") return { ...event, note: "С 2027 года в РСВ учитываются взносы на травматизм. Проверьте форму и данные за период." };
    return event;
  });
  events.push({ id: "sfr_sout_transition:2027", code: "sfr_sout_transition", period: "2027", due_date: "2027-04-25", kind: "report",
    agency: "СФР", condition: "sout_transition", amount_rub: null, formula: null, status: "unverified",
    note: "Переходный срок по закону № 357-ФЗ. Дата приходится на воскресенье. Уточните перенос и форму у СФР до активации." });
  await query(
    `INSERT INTO tax_obligations (id, code, period, source_due, kind, agency, condition, source_amount, formula, source_note, applicability, execution_evidence)
     SELECT id, code, period, due_date, kind, agency, condition, amount_rub, formula, note,
       CASE WHEN condition=$2 THEN 'excluded' ELSE 'unknown' END, CASE WHEN condition=$2 THEN note ELSE NULL END
     FROM jsonb_to_recordset($1::jsonb) AS src(id text, code text, period text, due_date date, kind text, agency text, condition text, amount_rub numeric, formula text, note text)
     ON CONFLICT (id) DO UPDATE SET source_due=EXCLUDED.source_due, condition=EXCLUDED.condition, agency=EXCLUDED.agency,
       source_amount=EXCLUDED.source_amount, formula=EXCLUDED.formula, source_note=EXCLUDED.source_note,
       deadline_source=CASE WHEN tax_obligations.due_override IS NULL AND tax_obligations.source_due<>EXCLUDED.source_due
         OR tax_obligations.condition<>EXCLUDED.condition OR tax_obligations.agency<>EXCLUDED.agency THEN NULL ELSE tax_obligations.deadline_source END,
       revision=tax_obligations.revision+1
     WHERE (tax_obligations.source_due,tax_obligations.condition,tax_obligations.agency,tax_obligations.source_amount,tax_obligations.formula,tax_obligations.source_note)
       IS DISTINCT FROM (EXCLUDED.source_due,EXCLUDED.condition,EXCLUDED.agency,EXCLUDED.source_amount,EXCLUDED.formula,EXCLUDED.source_note)`,
    [JSON.stringify(events),supersededReport],
  );
}

const columns = `id,code,period,kind,agency,condition,title,formula,source_note,source_amount,
  source_due::text,due_override::text,COALESCE(due_override,source_due)::text AS due,deadline_source,
  applicability,execution,execution_evidence,checked_on::text,executed_on::text,plan_amount,actual_amount,debt_amount,inputs,revision,actor`;

async function ensureTaxCalendar() {
  const [imported] = await query("SELECT 1 FROM tax_obligations WHERE title IS NULL LIMIT 1");
  if (!imported) await importTaxCalendar();
}

export async function listTaxEvents(month: string) {
  await ensureTaxCalendar();
  return query<TaxEvent>(`SELECT ${columns} FROM tax_obligations
    WHERE COALESCE(due_override,source_due) >= $1::date AND COALESCE(due_override,source_due) < $1::date + interval '1 month'
    ORDER BY due,id`, [`${month}-01`]);
}

export async function listTaxDebts(today: string) {
  const candidates = await query<TaxEvent>(`SELECT ${columns} FROM tax_obligations WHERE debt_amount > 0 ORDER BY due,id`);
  return candidates.filter(event => taxStatus(event, today) === "overdue");
}

export type TaxDocument = { id: string; name: string; kind: "report" | "receipt" | "order" };
export async function getTaxEvent(id: string) {
  await ensureTaxCalendar();
  const [event] = await query<TaxEvent>(`SELECT ${columns} FROM tax_obligations WHERE id=$1`, [id]);
  if (!event) return null;
  const documents = await query<TaxDocument>("SELECT id,name,kind FROM tax_documents WHERE obligation_id=$1 ORDER BY created_at DESC", [id]);
  return { event, documents };
}

export async function getTaxSettings(year: string): Promise<TaxSettings> {
  const [row] = await query<{ value: TaxSettings }>("SELECT value FROM app_settings WHERE key=$1", [`tax_settings:${year}`]);
  return row?.value ?? {
    rates: { usn_rate: calendar.company.usn_rate, deduction_fraction: 0.5, insurance_rate: calendar.company.standard_insurance_rate,
      excess_rate: 0.151, insurance_limit: year === "2026" ? 2979000 : year === "2027" ? 3311000 : null,
      mrot: year === "2026" ? calendar.company.mrot["2026"] : year === "2027" ? 28935 : null, injury_rate: null },
    formulas: {}, basis: null, revision: 0,
  };
}

export function taxAmounts(event: TaxEvent, settings: TaxSettings, today: string) {
  const status = taxStatus(event, today);
  const computed = event.kind !== "report" ? calculatedAmount(event.formula, event.period, event.inputs, settings) : null;
  return {
    status, computed, plan: event.plan_amount === null ? computed : Number(event.plan_amount),
    actual: event.actual_amount === null ? null : Number(event.actual_amount),
    debt: status === "overdue" && event.debt_amount !== null ? Number(event.debt_amount) : null,
  };
}

export async function getTaxFinance(period: string) {
  const rows = await query<TaxEvent>(
    `SELECT ${columns} FROM tax_obligations WHERE kind='payment' AND
       ((applicability <> 'excluded' AND to_char(COALESCE(due_override,source_due),'YYYY-MM')=$1) OR
        (applicability='applies' AND actual_amount IS NOT NULL AND to_char(executed_on,'YYYY-MM')=$1))`, [period],
  );
  const years = [...new Set(rows.map(event => event.period.slice(0, 4)))];
  const settings = new Map(await Promise.all(years.map(async year => [year, await getTaxSettings(year)] as const)));
  let planKopecks = 0;
  let factKopecks = 0;
  let planned = 0;
  let paid = 0;
  let unknown = 0;
  let review = 0;
  for (const event of rows) {
    if (event.due.startsWith(period) && event.applicability !== "excluded") {
      if (event.applicability !== "applies" || !event.deadline_source) review++;
      else {
        const configured = settings.get(event.period.slice(0, 4))!;
        const amount = event.plan_amount === null
          ? calculatedAmount(event.formula, event.period, event.inputs, configured) : Number(event.plan_amount);
        if (amount === null) unknown++;
        else { planKopecks += Math.round(amount * 100); planned++; }
      }
    }
    if (event.applicability === "applies" && event.executed_on?.startsWith(period) && event.actual_amount !== null) {
      factKopecks += Math.round(Number(event.actual_amount) * 100);
      paid++;
    }
  }
  return { plan: planned ? planKopecks / 100 : null, fact: paid ? factKopecks / 100 : null, unknown, review };
}

export async function getTaxPaymentHistory(year: string): Promise<TaxPaymentMonth[]> {
  const rows = await query<{ period: string; formula: string | null; total: string }>(
    `SELECT to_char(executed_on, 'YYYY-MM') AS period, formula, sum(actual_amount) AS total
     FROM tax_obligations
     WHERE kind='payment' AND applicability='applies' AND actual_amount IS NOT NULL
       AND executed_on >= $1::date AND executed_on < $1::date + interval '1 year'
     GROUP BY 1,2`, [`${year}-01-01`],
  );
  const months = Array.from({ length: 12 }, (_, i): TaxPaymentMonth => ({
    period: `${year}-${String(i + 1).padStart(2, "0")}`, taxes: null, insurance: null, other: null,
  }));
  for (const row of rows) {
    const month = months[Number(row.period.slice(5)) - 1]!;
    const formula = formulaName(row.formula);
    const category = formula === "injury" || formula === "insurance_total" ? "insurance"
      : formula === "usn_due" || formula === "vat_installment" || formula === "ndfl_withheld" ? "taxes" : "other";
    month[category] = (Math.round((month[category] ?? 0) * 100) + Math.round(Number(row.total) * 100)) / 100;
  }
  return months;
}
