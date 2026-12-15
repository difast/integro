import "server-only";
import { withTransaction } from "@/lib/db";
import { notify } from "@/lib/notifications/service";
import { dateLabel, taxDate, taxPath, taxPeriodLabel, taxTitle } from "./model";

export async function enqueueTaxReminders(now: Date) {
  const today = taxDate(now);
  await withTransaction(async db => {
    const { rows } = await db.query<{ id: string; code: string; title: string | null; period: string; due: string; days: number }>(
      `SELECT id,code,title,period,COALESCE(due_override,source_due)::text AS due,
        COALESCE(due_override,source_due)-$1::date AS days
       FROM tax_obligations
       WHERE applicability='applies' AND execution='open' AND deadline_source IS NOT NULL
       AND COALESCE(due_override,source_due) IN ($1::date+14,$1::date+7,$1::date+3,$1::date+1)
       ORDER BY id FOR SHARE`, [today],
    );
    for (const event of rows) {
      await notify({
        type: "tax_deadline", channel: "system", title: `Налоги и отчётность · за ${event.days} дн.`,
        body: `${taxTitle(event)} · ${taxPeriodLabel(event.period)}. Срок ${dateLabel(event.due)}.`,
        link: `${taxPath}?event=${encodeURIComponent(event.id)}`,
        dedupeKey: `tax:${event.id}:${event.due}:${event.days}`,
      }, db);
    }
  });
}
