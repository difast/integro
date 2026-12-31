import "server-only";
import type { PoolClient } from "pg";
import { query, withTransaction } from "@/lib/db";
import { periodToDate, shiftPeriod } from "@/lib/sales-plan/period";
import type { AdExpense, AdExpenseKind, Campaign, CampaignInput, CampaignMetrics, ContactType } from "./campaigns";

const columns = `c.*, c.starts_on::text, c.ends_on::text, c.published_on::text,
  l.title,l.slug,l.utm_source,l.utm_medium,l.utm_campaign,l.target_path`;

export async function listCampaigns() {
  return query<Campaign>(`SELECT ${columns} FROM ad_campaigns c JOIN marketing_links l ON l.id=c.link_id
    ORDER BY c.starts_on DESC, l.title, c.id`);
}

export async function saveCampaign(id: string, revision: number | null, input: CampaignInput, path: string) {
  return withTransaction(async db => {
    if (revision === null) {
      const slug = "ad-" + id.replaceAll("-", "");
      const medium = input.platform === "social_post" ? "paid_social" : "cpc";
      const link = await db.query<{ id: number }>(`INSERT INTO marketing_links
        (slug,title,target_path,utm_source,utm_medium,utm_campaign) VALUES ($1,$2,$3,$4,$5,$1)
        ON CONFLICT (slug) DO NOTHING RETURNING id`, [slug,input.title,path,input.platform,medium]);
      if (!link.rows[0]) return Boolean((await db.query("SELECT 1 FROM ad_campaigns WHERE id=$1", [id])).rowCount);
      await db.query(`INSERT INTO ad_campaigns (id,link_id,platform,status,service,starts_on,ends_on,placement,publication_url,published_on)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [id,link.rows[0].id,input.platform,input.status,input.service,input.starts_on,input.ends_on,input.placement,input.publication_url,input.published_on]);
      return true;
    }
    const updated = await db.query<{ link_id: number }>(`UPDATE ad_campaigns SET status=$3, service=$4, starts_on=$5, ends_on=$6,
      placement=$7, publication_url=$8, published_on=$9, revision=revision+1
      WHERE id=$1 AND revision=$2 AND platform=$10 RETURNING link_id`,
    [id,revision,input.status,input.service,input.starts_on,input.ends_on,input.placement,input.publication_url,input.published_on,input.platform]);
    if (!updated.rows[0]) return false;
    await db.query("UPDATE marketing_links SET title=$2,target_path=$3 WHERE id=$1", [updated.rows[0].link_id,input.title,path]);
    return true;
  });
}

export async function setCampaignBudget(id: string, month: string, amount: string | null) {
  if (amount === null) {
    await query("DELETE FROM ad_budgets WHERE campaign_id=$1 AND month=$2", [id,periodToDate(month)]);
    return;
  }
  await query(`INSERT INTO ad_budgets (campaign_id,month,planned) VALUES ($1,$2,$3)
    ON CONFLICT (campaign_id,month) DO UPDATE SET planned=EXCLUDED.planned`, [id,periodToDate(month),amount]);
}

export async function deleteCampaign(id: string, revision: number): Promise<boolean> {
  return withTransaction(async db => {
    const { rows: [campaign] } = await db.query<{ link_id: number }>(
      "SELECT link_id FROM ad_campaigns WHERE id=$1 AND revision=$2 FOR UPDATE", [id, revision],
    );
    if (!campaign) return false;
    await db.query("DELETE FROM ad_request_sources WHERE campaign_id=$1", [id]);
    await db.query("DELETE FROM ad_campaigns WHERE id=$1", [id]);
    await db.query("DELETE FROM marketing_links WHERE id=$1", [campaign.link_id]);
    return true;
  });
}

export async function deleteCampaignBudget(id: string, month: string, amount: number): Promise<boolean> {
  const rows = await query(
    "DELETE FROM ad_budgets WHERE campaign_id=$1 AND month=$2 AND planned=$3 RETURNING campaign_id",
    [id, periodToDate(month), amount],
  );
  return rows.length > 0;
}

export async function deleteAdExpense(id: string, revision: number): Promise<boolean> {
  const rows = await query("DELETE FROM ad_expenses WHERE id=$1 AND revision=$2 RETURNING id", [id, revision]);
  return rows.length > 0;
}

export async function saveAdExpense(
  id: string, campaign: string, revision: number | null, month: string, paid: string, amount: string,
  description: string, kind: AdExpenseKind = "other",
) {
  const values = [id, campaign, periodToDate(month), paid, amount, description, kind];
  if (revision === null) {
    const result = await query<{ id: string }>(`INSERT INTO ad_expenses (id,campaign_id,month,paid_on,amount,description,kind)
      SELECT $1,c.id,$3,$4,$5,$6,$7 FROM ad_campaigns c WHERE c.id=$2 AND ($7='other' OR c.platform='avito')
      ON CONFLICT (id) DO NOTHING RETURNING id`, values);
    return Boolean(result[0]) || Boolean((await query(
      `SELECT 1 FROM ad_expenses WHERE id=$1 AND campaign_id=$2 AND month=$3 AND paid_on=$4
        AND amount=$5 AND description=$6 AND coalesce(kind,'other')=$7 AND revision=1`,
      values,
    ))[0]);
  }
  return Boolean((await query(`UPDATE ad_expenses e SET month=$3, paid_on=$4, amount=$5, description=$6, kind=$7, revision=e.revision+1
    FROM ad_campaigns c WHERE e.id=$1 AND e.campaign_id=$2 AND e.revision=$8 AND c.id=e.campaign_id
      AND ($7='other' OR c.platform='avito') RETURNING e.id`, [...values, revision]))[0]);
}

export function listAdExpenses(month: string, byPaymentDate = false) {
  const filter = byPaymentDate ? "paid_on >= $1 AND paid_on < $2" : "month = $1";
  const dates = byPaymentDate ? [periodToDate(month), periodToDate(shiftPeriod(month, 1))] : [periodToDate(month)];
  return query<AdExpense>(`SELECT id,campaign_id,to_char(month,'YYYY-MM') AS month,paid_on::text,amount,description,coalesce(kind,'other') AS kind,revision
    FROM ad_expenses WHERE ${filter} ORDER BY paid_on DESC,id`, dates);
}

const autoSource = "r.attribution->>'utm_source'=l.utm_source AND r.attribution->>'utm_campaign'=l.utm_campaign";
const campaignAssignment = "CASE WHEN s.request_id IS NOT NULL THEN s.campaign_id ELSE a.id END";
const campaignJoins = `
  LEFT JOIN ad_request_sources s ON s.request_id=r.id
  LEFT JOIN LATERAL (
    SELECT c.id FROM ad_campaigns c JOIN marketing_links l ON l.id=c.link_id
    WHERE s.request_id IS NULL AND ${autoSource}
  ) a ON true`;

export async function campaignClientCounts() {
  const rows = await query<{ campaign_id: string; count: number }>(`
    SELECT ${campaignAssignment} AS campaign_id,
      count(DISTINCT CASE
        WHEN r.phone_digits<>'' THEN 'phone:' || r.phone_digits
        WHEN trim(r.email)<>'' THEN 'email:' || lower(trim(r.email))
        WHEN r.chat_client_id IS NOT NULL THEN 'chat:' || r.chat_client_id::text
        ELSE 'request:' || r.id::text
      END)::int AS count
    FROM requests r ${campaignJoins}
    WHERE ${campaignAssignment} IS NOT NULL GROUP BY 1
  `);
  return new Map(rows.map(row => [row.campaign_id, row.count]));
}

export const campaignRequestsPageSize = 25;

export async function campaignRequests(id: string, page: number) {
  const rows = await query<{ id: string; name: string; created_at: Date; total: number }>(`
    SELECT r.id,r.name,r.created_at,count(*) OVER()::int AS total
    FROM requests r ${campaignJoins}
    WHERE ${campaignAssignment}=$1
    ORDER BY r.created_at DESC,r.id DESC LIMIT $2 OFFSET $3
  `, [id,campaignRequestsPageSize,(page-1)*campaignRequestsPageSize]);
  return { rows, total: rows[0]?.total ?? 0 };
}


export async function campaignMetrics(month: string) {
  const rows = await query<{ id: string; plan: string | null; spend: string | null; cash: string | null; leads: string; won: string; revenue: string }>(`
    WITH cohort AS (
      SELECT r.id, r.stage, r.paid_amount, r.payment_status, r.currency,
        ${campaignAssignment} AS campaign_id
      FROM requests r ${campaignJoins}
      WHERE r.created_at >= ($1::date::timestamp AT TIME ZONE 'Europe/Moscow')
        AND r.created_at < ($2::date::timestamp AT TIME ZONE 'Europe/Moscow')
    ), results AS (
      SELECT a.campaign_id,count(*) AS leads,count(*) FILTER (WHERE a.stage='won') AS won,
        sum(CASE WHEN p.entries>0 THEN coalesce(p.rub,0)
                 WHEN a.currency='RUB' AND a.payment_status IN ('partial','paid') THEN coalesce(a.paid_amount,0)
                 ELSE 0 END) AS revenue
      FROM cohort a
      LEFT JOIN LATERAL (
        SELECT count(*) AS entries, sum(amount) FILTER (WHERE currency='RUB') AS rub
        FROM sales_payments WHERE request_id=a.id
      ) p ON true
      WHERE a.campaign_id IS NOT NULL GROUP BY a.campaign_id
    ), expenses AS (
      SELECT campaign_id, sum(amount) FILTER (WHERE month=$1) AS spend,
        sum(amount) FILTER (WHERE paid_on >= $1 AND paid_on < $2) AS cash
      FROM ad_expenses WHERE month=$1 OR (paid_on >= $1 AND paid_on < $2) GROUP BY campaign_id
    )
    SELECT c.id,b.planned AS plan,e.spend,e.cash,coalesce(r.leads,0) AS leads,coalesce(r.won,0) AS won,coalesce(r.revenue,0) AS revenue
    FROM ad_campaigns c LEFT JOIN ad_budgets b ON b.campaign_id=c.id AND b.month=$1
    LEFT JOIN expenses e ON e.campaign_id=c.id LEFT JOIN results r ON r.campaign_id=c.id
  `, [periodToDate(month), periodToDate(shiftPeriod(month, 1))]);
  const nullable = (value: string | null) => value === null ? null : Number(value);
  return new Map<string, CampaignMetrics>(rows.map(row => [row.id,{
    plan:nullable(row.plan),spend:nullable(row.spend),cash:nullable(row.cash),
    leads:Number(row.leads),won:Number(row.won),revenue:Number(row.revenue),
  }]));
}

export async function requestCampaignSource(id: string) {
  const [source] = await query<{ selected: string | null; campaign_id: string | null; contact_type: ContactType | null; title: string | null }>(`
    SELECT CASE WHEN s.request_id IS NULL THEN 'auto' WHEN s.campaign_id IS NULL THEN 'exclude' ELSE s.campaign_id::text END AS selected,
      c.id AS campaign_id,s.contact_type,l.title
    FROM requests r ${campaignJoins}
    LEFT JOIN ad_campaigns c ON c.id=(${campaignAssignment})
    LEFT JOIN marketing_links l ON l.id=c.link_id
    WHERE r.id=$1`, [id]);
  return source ?? null;
}

export async function setRequestCampaign(id: string, selected: string, contact: ContactType | null, db?: Pick<PoolClient, "query">) {
  const run = (sql: string, params: unknown[]) => db ? db.query(sql, params) : query(sql, params);
  if (selected === "auto") {
    await run("DELETE FROM ad_request_sources WHERE request_id=$1", [id]);
    return;
  }
  await run(`INSERT INTO ad_request_sources (request_id,campaign_id,contact_type) VALUES ($1,$2,$3)
    ON CONFLICT (request_id) DO UPDATE SET campaign_id=EXCLUDED.campaign_id,contact_type=EXCLUDED.contact_type`,
  [id,selected === "exclude" ? null : selected,contact]);
}
