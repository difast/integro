import "server-only";
import { runScheduledBackup } from "@/lib/backup/run";
import { sweepChats } from "@/lib/chat/processor";
import { describeDbError, isDatabaseConfigured, query } from "@/lib/db";
import { enqueueWeeklyDigest } from "@/lib/notifications/weekly-digest";
import { deliverPendingNotifications } from "@/lib/notifications/delivery";
import { syncNewSalesDeals } from "@/lib/sales-workflow/repository";
import { enqueueSalesOverdue } from "@/lib/sales-workflow/overview";
import { enqueueTaxReminders } from "@/lib/tax-calendar/reminders";
import { purgePublicLimits } from "@/lib/rate-limit";
import { checkCaptchaConfiguration } from "./captcha";
import { runHealthChecks } from "./health";
import { runRetention } from "./retention";

/**
 * Фоновый цикл сервера (раз в минуту, запускается из src/instrumentation.ts): досылка сообщений ботов,
 * доставка уведомлений, автоматические сообщения, ежедневная резервная копия, сроки хранения и проверка
 * интеграций раз в 30 минут. Каждая задача защищена от параллельного запуска и не роняет остальные.
 */

let lastHealth = 0;
let lastRetention = 0;
let ticking = false;

export async function maintenanceTick(now = Date.now()): Promise<void> {
  if (ticking || !isDatabaseConfigured()) return;
  ticking = true;
  try {
    const tasks: [string, () => Promise<unknown>][] = [
      ["public_limits", () => purgePublicLimits()],
      ["admin_email_codes", () => query("DELETE FROM admin_email_challenges WHERE expires_at <= now()")],
      ["sales_deals", () => syncNewSalesDeals()],
      ["sales_overdue", () => enqueueSalesOverdue()],
      ["weekly_digest", () => enqueueWeeklyDigest(new Date(now))],
      ["tax_deadlines", () => enqueueTaxReminders(new Date(now))],
      ["notifications", () => deliverPendingNotifications()],
      ["chats", () => sweepChats()],
      ["backup", () => runScheduledBackup(new Date(now))],
    ];
    if (now - lastHealth > 30 * 60_000) {
      lastHealth = now;
      tasks.push(["health", () => runHealthChecks()]);
      tasks.push(["captcha_configuration", () => checkCaptchaConfiguration()]);
    }
    if (now - lastRetention > 24 * 60 * 60_000) {
      lastRetention = now;
      tasks.push(["retention", () => runRetention()]);
      tasks.push(["expired_admin_sessions", () => query("DELETE FROM admin_sessions WHERE expires_at <= now()")]);
      tasks.push(["retired_login_attempts", () => query("DELETE FROM admin_login_attempts WHERE attempted_at < now()-interval '1 day'")]);
    }
    for (const [name, task] of tasks) {
      try {
        await task();
      } catch (error) {
        console.error(`[scheduler] ${name} failed:`, describeDbError(error));
      }
    }
  } finally {
    ticking = false;
  }
}
