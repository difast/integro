import "server-only";
import { query } from "@/lib/db";
import { searchDigits } from "@/lib/requests/filters";
import type { RequestStatus } from "@/lib/requests/statuses";
import type { RequestStage } from "@/lib/requests/funnel";
import { periodToDate, shiftPeriod } from "@/lib/sales-plan/period";
import { salesPath, type Deal, type SalesProposal, type SalesTask } from "./repository";

export function listSalesDesk(q: string, page: number) {
  return query<Pick<Deal,"stage"|"next_at"|"next_action"|"relation"> & {
    id: string; name: string; channel: string; service_title: string; legacy: RequestStage;
    phone: string; email: string; assignee: string | null; status: RequestStatus;
    managed: boolean; total: number;
  }>(`SELECT r.id,r.name,r.channel,r.service_title,r.phone,r.email,r.assignee,r.status,r.stage AS legacy,d.stage,d.next_at,d.next_action,
      CASE WHEN d.related_request IS NOT NULL THEN d.relation END AS relation, d.request_id IS NOT NULL AS managed,
      count(*) OVER()::int AS total
    FROM requests r LEFT JOIN sales_deals d ON d.request_id=r.id
    WHERE $1='' OR strpos(lower(r.name),lower($1))>0 OR strpos(lower(r.email),lower($1))>0 OR strpos(r.phone,$1)>0 OR (length($3) >= 3 AND strpos(r.phone_digits,$3)>0) OR r.id::text=$1
    ORDER BY r.updated_at DESC, r.created_at DESC, r.id LIMIT 30 OFFSET $2`, [q, (page - 1) * 30, searchDigits(q)]);
}

export async function getDealExtras(id: string) {
  const [tasks, proposals, events, documents, candidates] = await Promise.all([
    query<SalesTask>(`SELECT * FROM sales_tasks WHERE request_id=$1 ORDER BY
      (completed_at IS NOT NULL OR cancelled_at IS NOT NULL),due_at DESC LIMIT 100`, [id]),
    query<SalesProposal>("SELECT * FROM sales_proposals WHERE request_id=$1 ORDER BY version DESC", [id]),
    query<{ id: string; kind: string; actor: string; note: string; created_at: Date }>(
      "SELECT * FROM sales_events WHERE request_id=$1 ORDER BY id DESC LIMIT 100", [id]),
    query<{ id: string; name: string; size: number }>(
      "SELECT id,name,octet_length(content) AS size FROM sales_documents WHERE request_id=$1 ORDER BY created_at DESC", [id]),
    query<{ id: string; name: string; service_title: string }>(`SELECT other.id,other.name,other.service_title FROM requests r
      JOIN requests other ON other.id<>r.id AND ((r.phone_digits<>'' AND other.phone_digits=r.phone_digits) OR
        (r.email<>'' AND lower(other.email)=lower(r.email))) WHERE r.id=$1 ORDER BY other.created_at DESC LIMIT 12`, [id]),
  ]);
  return { tasks, proposals, events, documents, candidates };
}

export const listOverdueSales = () => query<{ id: string; key: string; name: string; label: string; due_at: Date }>(`
  SELECT d.request_id AS id,t.key,r.name,t.label,t.due_at FROM sales_tasks t
  JOIN sales_deals d USING(request_id) JOIN requests r ON r.id=d.request_id
  WHERE t.due_at<now() AND t.completed_at IS NULL AND t.cancelled_at IS NULL ORDER BY t.due_at LIMIT 100`);

export async function enqueueSalesOverdue() {
  // Эти события видны в колокольчике CRM и не создают заданий на внешнюю доставку.
  await query(`INSERT INTO notifications (type,channel,title,body,link,dedupe_key)
    SELECT 'system','sales','Просрочена задача отдела продаж',left(t.label,500),
      $1 || '/' || t.request_id::text,'sales:overdue:' || t.request_id::text || ':' || t.key
    FROM sales_tasks t WHERE t.due_at<now() AND t.completed_at IS NULL AND t.cancelled_at IS NULL
    AND NOT EXISTS(SELECT 1 FROM notifications n WHERE n.dedupe_key='sales:overdue:' || t.request_id::text || ':' || t.key)
    ORDER BY t.due_at LIMIT 100 ON CONFLICT(dedupe_key) DO NOTHING`, [salesPath]);
}

type Totals = { currency: string; contracts: string; payments: string; revenue: string | null; avg_won: string | null };
type Metrics = {
  total: number; contacted: number; losses: number; matured: number; matured_won: number;
  open: number; no_next: number; due: number; met: number;
};
export async function salesKpi(month: string, maturityDays: number | null) {
  const from = periodToDate(month), to = periodToDate(shiftPeriod(month, 1));
  const [totals, counts, reconciliation, channels, stages, reasons, revenueRows] = await Promise.all([
    query<Totals>(`WITH sums AS (
      SELECT currency, sum(deal_amount) FILTER (WHERE contract_date >= $1 AND contract_date < $2) AS contracts,
        sum(paid_amount) FILTER (WHERE paid_at >= $1 AND paid_at < $2 AND payment_status<>'none'
          AND NOT EXISTS (SELECT 1 FROM sales_payments p WHERE p.request_id=r.id)) AS legacy_payments,
        avg(deal_amount) FILTER (WHERE r.stage='won' AND coalesce(d.won_at,r.stage_changed_at) >= ($1::date::timestamp AT TIME ZONE 'Europe/Moscow')
          AND coalesce(d.won_at,r.stage_changed_at) < ($2::date::timestamp AT TIME ZONE 'Europe/Moscow')) AS avg_won
      FROM requests r LEFT JOIN sales_deals d ON d.request_id=r.id
      WHERE NOT (d.relation IS NOT DISTINCT FROM 'duplicate' AND d.related_request IS NOT NULL)
      GROUP BY currency
    ), recognized AS (SELECT currency,sum(amount) AS revenue FROM sales_revenue WHERE recognized_on >= $1 AND recognized_on < $2 GROUP BY currency),
    payments AS (SELECT p.currency,sum(p.amount) AS ledger_amount FROM sales_payments p JOIN sales_deals d USING(request_id)
      WHERE p.paid_on >= $1 AND p.paid_on < $2 AND NOT (d.relation IS NOT DISTINCT FROM 'duplicate' AND d.related_request IS NOT NULL) GROUP BY p.currency)
    SELECT currency,coalesce(contracts,0)::text AS contracts,(coalesce(legacy_payments,0)+coalesce(ledger_amount,0))::text AS payments,
      revenue::text,avg_won::text FROM sums FULL JOIN recognized USING(currency) FULL JOIN payments USING(currency)
    WHERE contracts IS NOT NULL OR legacy_payments IS NOT NULL OR ledger_amount IS NOT NULL OR revenue IS NOT NULL OR avg_won IS NOT NULL ORDER BY currency`, [from, to]),
    query<Metrics>(`WITH cohort AS (
      SELECT r.stage AS base_stage,d.*,r.id FROM requests r LEFT JOIN sales_deals d ON d.request_id=r.id
      WHERE r.created_at>=($1::date::timestamp AT TIME ZONE 'Europe/Moscow') AND r.created_at<($2::date::timestamp AT TIME ZONE 'Europe/Moscow')
        AND NOT (d.relation IS NOT DISTINCT FROM 'duplicate' AND d.related_request IS NOT NULL)
    ), tasks AS (
      SELECT count(*)::int AS due, count(*) FILTER(WHERE completed_at<=due_at)::int AS met
      FROM sales_tasks WHERE due_at<=now() AND due_at>=($1::date::timestamp AT TIME ZONE 'Europe/Moscow')
        AND due_at<($2::date::timestamp AT TIME ZONE 'Europe/Moscow') AND (cancelled_at IS NULL OR cancelled_at>due_at)
    ), open_deals AS (
      SELECT count(*)::int AS open, count(*) FILTER(WHERE NOT EXISTS (SELECT 1 FROM sales_tasks t WHERE t.request_id=r.id
         AND t.completed_at IS NULL AND t.cancelled_at IS NULL))::int AS no_next
      FROM requests r LEFT JOIN sales_deals d ON d.request_id=r.id
      WHERE r.stage NOT IN ('won','lost') AND NOT coalesce(d.no_contact,false)
        AND NOT (d.relation IS NOT DISTINCT FROM 'duplicate' AND d.related_request IS NOT NULL)
    ) SELECT count(*)::int AS total, count(first_contact_at)::int AS contacted,
       count(*) FILTER(WHERE manager_loss AND stage='lost')::int AS losses,
       count(*) FILTER(WHERE qualified_at<=now()-make_interval(days=>$3::integer))::int AS matured,
       count(*) FILTER(WHERE qualified_at<=now()-make_interval(days=>$3::integer) AND stage='won')::int AS matured_won,
       (SELECT open FROM open_deals) AS open,(SELECT no_next FROM open_deals) AS no_next,
       (SELECT due FROM tasks) AS due,(SELECT met FROM tasks) AS met FROM cohort`, [from, to, maturityDays]),
    query<{ found: number; registered: number }>("SELECT found,registered FROM sales_reconciliation WHERE month=$1", [from]),
    query<{ channel: string; count: number }>(`SELECT channel,count(*)::int FROM requests
      WHERE created_at>=($1::date::timestamp AT TIME ZONE 'Europe/Moscow') AND created_at<($2::date::timestamp AT TIME ZONE 'Europe/Moscow')
      GROUP BY channel ORDER BY count(*) DESC,channel`, [from,to]),
    query<{ stage: string; legacy: string; count: number }>(`SELECT coalesce(d.stage,'' ) AS stage,r.stage AS legacy,count(*)::int
       FROM requests r LEFT JOIN sales_deals d ON d.request_id=r.id
       WHERE r.created_at>=($1::date::timestamp AT TIME ZONE 'Europe/Moscow') AND r.created_at<($2::date::timestamp AT TIME ZONE 'Europe/Moscow')
         AND NOT (d.relation IS NOT DISTINCT FROM 'duplicate' AND d.related_request IS NOT NULL)
       GROUP BY d.stage,r.stage ORDER BY count(*) DESC`, [from,to]),
    query<{ title: string; count: number }>(`SELECT coalesce(l.title,'Причина не указана') AS title,count(*)::int
       FROM requests r LEFT JOIN loss_reasons l ON l.id=r.loss_reason_id WHERE r.stage='lost'
       AND r.stage_changed_at>=($1::date::timestamp AT TIME ZONE 'Europe/Moscow') AND r.stage_changed_at<($2::date::timestamp AT TIME ZONE 'Europe/Moscow')
       GROUP BY l.title ORDER BY count(*) DESC`, [from,to]),
    query<{ reference: string; day: string; amount: string; currency: string }>(`SELECT reference,recognized_on::text AS day,amount::text,currency
       FROM sales_revenue WHERE recognized_on >= $1 AND recognized_on < $2 ORDER BY recognized_on DESC,reference LIMIT 100`, [from,to]),
  ]);
  return { totals, counts: counts[0]!, reconciliation: reconciliation[0], channels, stages, reasons, revenueRows };
}
