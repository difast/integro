import "server-only";
import type { PoolClient } from "pg";
import { query, withTransaction } from "@/lib/db";
import { unnamedRequest } from "@/lib/requests/directions";
import { callbackLabel } from "@/lib/requests/callback";
import { searchDigits } from "@/lib/requests/filters";
import { isMailingEmail, mailingConsentRevision } from "./model";

const reviewed = "(coalesce(cardinality(r.review_reasons),0)=0 OR r.review_completed_at IS NOT NULL)";
const matchesRequest = "s.email=lower(trim(r.email))";
const active = `s.confirmed_at IS NOT NULL AND s.unsubscribed_at IS NULL AND ${matchesRequest} AND ${reviewed}`;
const pendingConfirmation = `s.confirmed_at IS NULL AND s.unsubscribed_at IS NULL AND
  s.requested_at > now()-interval '24 hours' AND ${matchesRequest} AND ${reviewed}`;

export async function recordMailingOptIn(db: Pick<PoolClient, "query">, requestId: string, email: string) {
  if (!isMailingEmail(email)) return;
  await db.query(`
    INSERT INTO mailing_subscriptions(email, request_id, consent_revision)
    VALUES(lower(trim($1)), $2, $3)
    ON CONFLICT(email) DO UPDATE SET request_id=EXCLUDED.request_id, consent_revision=EXCLUDED.consent_revision,
      requested_at=now(), confirmation_token=gen_random_uuid(), confirmation_started_at=NULL,
      confirmed_at=NULL, unsubscribed_at=NULL
    WHERE (mailing_subscriptions.confirmed_at IS NULL OR mailing_subscriptions.unsubscribed_at IS NOT NULL)
      AND mailing_subscriptions.requested_at <= now()-interval '24 hours'
  `, [email, requestId, mailingConsentRevision]);
}

export const contactsPageSize = 40;

export async function listMailingContacts(search: string, offset: number) {
  const params = [search.toLowerCase(), searchDigits(search), contactsPageSize, offset, callbackLabel, unnamedRequest];
  const rows = await query<{ id: string; name: string; email: string; phone: string; email_unavailable: boolean | null; no_answer: boolean; total: number }>(`
    WITH keyed AS (
      SELECT id,CASE WHEN name=$6 OR (name=$5 AND strpos(coalesce(context,''),$5)=1) THEN '' ELSE name END AS name,
        email,phone,phone_digits,email_unavailable,status,updated_at,created_at, CASE
        WHEN trim(email)<>'' THEN 'email:' || lower(trim(email))
        WHEN phone_digits<>'' THEN 'phone:' || phone_digits ELSE 'id:' || id::text END AS contact_key
      FROM requests
      WHERE (trim(name)<>'' AND name<>$6) OR trim(email)<>'' OR trim(phone)<>''
    ), latest AS (
      SELECT DISTINCT ON (contact_key) id,email,phone,phone_digits,email_unavailable,updated_at,
        status='no_answer' AS no_answer,
        first_value(name) OVER (PARTITION BY contact_key ORDER BY (name=''),updated_at DESC,created_at DESC,id) AS name
      FROM keyed ORDER BY contact_key,updated_at DESC,created_at DESC,id
    )
    SELECT id,name,email,phone,email_unavailable,no_answer,count(*) OVER ()::int AS total FROM latest
    WHERE $1='' OR strpos(lower(name),$1)>0 OR strpos(lower(email),$1)>0
      OR ($2<>'' AND strpos(phone_digits,$2)>0)
    ORDER BY updated_at DESC,id LIMIT $3 OFFSET $4
  `, params);
  return {
    contacts: rows.map(({ id, name, email, phone, email_unavailable, no_answer }) => ({
      id, name, email, phone, emailUnavailable: Boolean(email_unavailable), noAnswer: no_answer,
    })),
    total: rows[0]?.total ?? 0,
  };
}

export async function countMailingAudience() {
  const [row] = await query<{ total: number }>(`
    SELECT count(*)::int AS total FROM mailing_subscriptions s JOIN requests r ON r.id=s.request_id WHERE ${active}
  `);
  return row?.total ?? 0;
}

class AudienceChanged extends Error {}

export async function enqueueMailing(id: string, subject: string, body: string, actor: string, expected: number) {
  try {
    return await withTransaction(async db => {
      const created = await db.query(`
        INSERT INTO mailing_campaigns(id,subject,body,actor) VALUES($1,$2,$3,$4)
        ON CONFLICT(id) DO NOTHING RETURNING id
      `, [id, subject, body, actor]);
      if (!created.rowCount) {
        const existing = await db.query(
          "SELECT id FROM mailing_campaigns WHERE id=$1 AND subject=$2 AND body=$3 AND actor=$4",
          [id, subject, body, actor],
        );
        return existing.rowCount ? "queued" : "changed";
      }
      const result = await db.query(`
        INSERT INTO mailing_recipients(campaign_id,email,opt_in_token)
        SELECT $1,s.email,s.confirmation_token FROM mailing_subscriptions s JOIN requests r ON r.id=s.request_id
        WHERE ${active}
      `, [id]);
      if (!result.rowCount || result.rowCount !== expected) throw new AudienceChanged();
      return "queued";
    });
  } catch (error) {
    if (error instanceof AudienceChanged) return "changed";
    throw error;
  }
}

export function listMailings() {
  return query<{
    id: string; subject: string; created_at: Date; total: number; accepted: number; waiting: number;
    failed: number; skipped: number; unknown: number;
  }>(`
    SELECT c.id,c.subject,c.created_at,count(d.email)::int AS total,
      count(*) FILTER (WHERE d.status='sent')::int AS accepted,
      count(*) FILTER (WHERE d.status IN ('pending','sending'))::int AS waiting,
      count(*) FILTER (WHERE d.status='failed')::int AS failed,
      count(*) FILTER (WHERE d.status='skipped')::int AS skipped,
      count(*) FILTER (WHERE d.status='unknown')::int AS unknown
    FROM (SELECT * FROM mailing_campaigns ORDER BY created_at DESC,id LIMIT 30) c
    LEFT JOIN mailing_recipients d ON d.campaign_id=c.id
    GROUP BY c.id,c.subject,c.created_at ORDER BY c.created_at DESC,c.id
  `);
}

export async function confirmMailingSubscription(token: string) {
  return (await query(
    `UPDATE mailing_subscriptions s SET confirmed_at=now() FROM requests r
     WHERE s.confirmation_token=$1 AND r.id=s.request_id AND s.confirmation_started_at IS NOT NULL AND ${pendingConfirmation}
     RETURNING s.confirmation_token`, [token],
  )).length > 0;
}

export async function unsubscribeMailing(token: string) {
  return (await query(
    `UPDATE mailing_subscriptions SET unsubscribed_at=coalesce(unsubscribed_at,now())
      WHERE unsubscribe_token=$1 RETURNING unsubscribe_token`, [token],
  )).length > 0;
}

export async function claimMailingConfirmation() {
  return withTransaction(async db => {
    await db.query("SELECT pg_advisory_xact_lock(4812391)");
    const { rows: [limit] } = await db.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM mailing_subscriptions WHERE confirmation_started_at>now()-interval '1 minute'",
    );
    if ((limit?.count ?? 0) >= 3) return null;
    const { rows: [item] } = await db.query<{ email: string; token: string }>(`
      WITH next AS (
        SELECT s.email FROM mailing_subscriptions s JOIN requests r ON r.id=s.request_id
        WHERE s.confirmation_started_at IS NULL AND ${pendingConfirmation}
        ORDER BY s.requested_at FOR UPDATE OF s SKIP LOCKED LIMIT 1
      )
      UPDATE mailing_subscriptions s SET confirmation_started_at=now() FROM next
      WHERE s.email=next.email RETURNING s.email,s.confirmation_token::text AS token
    `);
    return item ?? null;
  });
}

export async function claimMailingRecipient() {
  return withTransaction(async db => {
    await db.query("SELECT pg_advisory_xact_lock(4812392)");
    const { rows: [limit] } = await db.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM mailing_recipients WHERE started_at>now()-interval '1 minute'",
    );
    if ((limit?.count ?? 0) >= 5) return null;
    const { rows: [item] } = await db.query<{ campaign_id: string; email: string }>(`
      WITH next AS (
        SELECT d.campaign_id,d.email FROM mailing_recipients d
        JOIN mailing_campaigns c ON c.id=d.campaign_id WHERE d.status='pending'
        ORDER BY c.created_at,d.campaign_id,d.email FOR UPDATE OF d SKIP LOCKED LIMIT 1
      )
      UPDATE mailing_recipients d SET status='sending',started_at=now() FROM next
      WHERE d.campaign_id=next.campaign_id AND d.email=next.email RETURNING d.campaign_id,d.email
    `);
    return item ?? null;
  });
}

export async function mailingDelivery(campaign: string, email: string) {
  const [row] = await query<{ subject: string; body: string; token: string }>(`
    SELECT c.subject,c.body,s.unsubscribe_token::text AS token
    FROM mailing_recipients d JOIN mailing_campaigns c ON c.id=d.campaign_id
    JOIN mailing_subscriptions s ON s.email=d.email AND s.confirmation_token=d.opt_in_token
    JOIN requests r ON r.id=s.request_id
    WHERE d.campaign_id=$1 AND d.email=$2 AND d.status='sending' AND ${active}
  `, [campaign, email]);
  return row ?? null;
}

export async function finishMailingDelivery(campaign: string, email: string, status: "sent" | "failed" | "skipped" | "unknown") {
  await query("UPDATE mailing_recipients SET status=$3 WHERE campaign_id=$1 AND email=$2 AND status='sending'", [campaign, email, status]);
}

export async function recoverMailingDeliveries() {
  await query("UPDATE mailing_recipients SET status='unknown' WHERE status='sending' AND started_at<now()-interval '5 minutes'");
}
