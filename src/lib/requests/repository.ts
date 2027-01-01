import "server-only";
import { currentServiceUrl, isRetiredService } from "@/config/legacy-service-urls";
import type { PoolClient } from "pg";
import { query, withTransaction } from "@/lib/db";
import { recordMailingOptIn } from "@/lib/mailing/repository";
import { recordChanges } from "./history";
import type { Attribution } from "./attribution";
import { isFinishedRequest, isManualRequestContext, type OpenRequestStage, type PaymentStatus, type RequestChannel, type RequestStage } from "./funnel";
import { buildWhere, PAGE_SIZE, searchDigits, type RequestFilters } from "./filters";
import { hasContactOnlyDescription, type ReviewReason } from "./screening";
import type { RequestStatus } from "./statuses";

export type RequestRecord = {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  name: string;
  phone: string;
  email: string;
  emailUnavailable: boolean;
  service: string;
  serviceTitle: string;
  message: string;
  status: RequestStatus;
  notes: string;
  sourcePage: string | null;
  context: string | null;
  consentRevision: string;
  channel: RequestChannel;
  chatClientId: string | null;
  sourceNote: string | null;
  attribution: Attribution | null;
  stage: RequestStage;
  stageBeforeNoAnswer: OpenRequestStage | null;
  stageChangedAt: Date | null;
  lossReasonId: number | null;
  lossComment: string | null;
  assignee: string | null;
  dealAmount: string | null;
  currency: string;
  contractDate: string | null;
  paymentStatus: PaymentStatus;
  paidAmount: string | null;
  paidAt: string | null;
  /** Направление плана продаж (sales_directions.id); null — не классифицирована. */
  directionId: string | null;
  reviewReasons: ReviewReason[];
  reviewCompletedAt: Date | null;
};

export type RequestListItem = Pick<RequestRecord, "id" | "createdAt" | "name" | "phone" | "email" | "emailUnavailable" | "serviceTitle" | "status" | "channel" | "stage" | "assignee" | "reviewReasons" | "reviewCompletedAt">;

type Row = {
  id: string;
  created_at: Date;
  updated_at: Date;
  name: string;
  phone: string;
  email: string;
  email_unavailable: boolean | null;
  service: string;
  service_title: string;
  message: string;
  status: RequestStatus;
  notes: string;
  source_page: string | null;
  context: string | null;
  consent_revision: string;
  channel: RequestChannel;
  chat_client_id: string | null;
  source_note: string | null;
  attribution: Attribution | null;
  stage: RequestStage;
  stage_before_no_answer: OpenRequestStage | null;
  stage_changed_at: Date | null;
  loss_reason_id: number | null;
  loss_comment: string | null;
  assignee: string | null;
  deal_amount: string | null;
  currency: string;
  contract_date: string | null;
  payment_status: PaymentStatus;
  paid_amount: string | null;
  paid_at: string | null;
  direction_id: string | null;
  review_reasons: ReviewReason[] | null;
  review_completed_at: Date | null;
};

const FULL_COLUMNS = `id, created_at, updated_at, name, phone, email, email_unavailable, service, service_title, message, status, notes, source_page, context, consent_revision, channel, chat_client_id,
  source_note, attribution, stage, stage_before_no_answer, stage_changed_at, loss_reason_id, loss_comment, assignee, deal_amount, currency,
  to_char(contract_date, 'YYYY-MM-DD') AS contract_date, payment_status, paid_amount, to_char(paid_at, 'YYYY-MM-DD') AS paid_at, direction_id, review_reasons, review_completed_at`;

function toRecord(row: Row): RequestRecord {
  return {
    id: row.id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    name: row.name,
    phone: row.phone,
    email: row.email,
    emailUnavailable: Boolean(row.email_unavailable),
    service: row.service,
    serviceTitle: row.service_title,
    message: row.message,
    status: row.status,
    notes: row.notes,
    sourcePage: row.source_page ? currentServiceUrl(row.source_page) : row.source_page,
    context: row.context,
    consentRevision: row.consent_revision,
    channel: row.channel,
    chatClientId: row.chat_client_id,
    sourceNote: row.source_note,
    attribution: row.attribution?.landing
      ? { ...row.attribution, landing: currentServiceUrl(row.attribution.landing) }
      : row.attribution,
    stage: row.stage,
    stageBeforeNoAnswer: row.stage_before_no_answer,
    stageChangedAt: row.stage_changed_at,
    lossReasonId: row.loss_reason_id,
    lossComment: row.loss_comment,
    assignee: row.assignee,
    dealAmount: row.deal_amount,
    currency: row.currency,
    contractDate: row.contract_date,
    paymentStatus: row.payment_status,
    paidAmount: row.paid_amount,
    paidAt: row.paid_at,
    directionId: row.direction_id,
    reviewReasons: row.review_reasons ?? [],
    reviewCompletedAt: row.review_completed_at,
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

export type NewRequest = {
  submissionKey: string;
  name: string;
  phone: string;
  email: string;
  emailUnavailable?: boolean;
  service: string;
  serviceTitle: string;
  message: string;
  sourcePage: string | null;
  context: string | null;
  consentRevision: string;
  /** Канал: форма на сайте (по умолчанию) или чат-бот мессенджера. */
  channel?: RequestChannel;
  chatClientId?: string | null;
  attribution?: Attribution | null;
  sourceNote?: string | null;
  screenPublic?: boolean;
  fillDurationMs?: number;
  mailingConsent?: boolean;
};

type Executor = Pick<PoolClient, "query">;

async function reviewReasons(input: NewRequest, db: Executor): Promise<ReviewReason[]> {
  const phone = searchDigits(input.phone);
  const email = input.email.trim().toLowerCase();
  const reasons: ReviewReason[] = [];
  if (input.fillDurationMs !== undefined && input.fillDurationMs >= 0 && input.fillDurationMs < 20_000) reasons.push("fast_fill");
  if (hasContactOnlyDescription(input.message)) reasons.push("contact_only");
  // Одинаковый порядок блокировок сериализует заявки по каждому контакту без блокировки всей таблицы.
  const keys = [phone && `phone:${phone}`, email && `email:${email}`].filter(Boolean).sort();
  for (const key of keys) await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 125481))", [key]);
  const { rows: [recent] } = await db.query<{ phone: boolean; email: boolean }>(
    `SELECT
       EXISTS (SELECT 1 FROM requests WHERE $1<>'' AND phone_digits=$1 AND phone_digits<>''
         AND created_at >= now()-interval '24 hours' AND submission_key<>$3) AS phone,
       EXISTS (SELECT 1 FROM requests WHERE $2<>'' AND lower(trim(email))=$2 AND email<>''
         AND created_at >= now()-interval '24 hours' AND submission_key<>$3) AS email`,
    [phone,email,input.submissionKey],
  );
  if (recent?.phone) reasons.push("repeat_phone");
  if (recent?.email) reasons.push("repeat_email");
  return reasons;
}

export async function confirmRequestReview(id: string): Promise<void> {
  await withTransaction(async db => {
    const result = await db.query(
      `UPDATE requests SET review_completed_at=now() WHERE id=$1 AND review_completed_at IS NULL
       AND cardinality(review_reasons)>0 RETURNING id`, [id],
    );
    if (result.rowCount) await recordChanges(db, id, [{ field: "spam_review", oldValue: null, newValue: "confirmed" }]);
  });
}

/**
 * Сохраняет заявку. Повторная отправка с тем же ключом (двойное нажатие, повтор
 * запроса) не создаёт дубликат: возвращается { created: false } и id существующей записи.
 */
export async function createRequest(input: NewRequest, db?: Executor): Promise<{ id: string; created: boolean; review?: boolean }> {
  if (input.screenPublic && !db) return withTransaction(client => createRequest(input, client));
  const reasons = input.screenPublic && db ? await reviewReasons(input, db) : [];

  const run = async <T extends { id: string }>(sql: string, params: unknown[]): Promise<T[]> =>
    db ? (await db.query<T>(sql, params)).rows : query<T>(sql, params);
  const retiredService = isRetiredService(input.service) || ["оценка", "оценочная деятельность"].includes(input.serviceTitle.trim().toLowerCase());
  const inserted = await run<{ id: string }>(
    // Направление плана продаж — по услуге, которую выбрал клиент (sales_directions.service_slugs); без услуги — не задано.
    `INSERT INTO requests (submission_key, name, phone, phone_digits, email, service, service_title, message, source_page, consent_revision, context, channel, chat_client_id, attribution, source_note, stage_changed_at, direction_id, review_reasons, email_unavailable)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, now(),
       (SELECT d.id FROM sales_directions d WHERE $6 <> '' AND $6 = ANY (d.service_slugs) ORDER BY d.sort LIMIT 1), $16, $17)
     ON CONFLICT (submission_key) DO NOTHING
     RETURNING id`,
    [
      input.submissionKey,
      input.name,
      input.phone,
      searchDigits(input.phone),
      input.email,
      retiredService ? "other" : input.service,
      retiredService ? "Другое" : input.serviceTitle,
      input.message,
      input.sourcePage ? currentServiceUrl(input.sourcePage).slice(0, 300) : input.sourcePage,
      input.consentRevision,
      input.context,
      input.channel ?? "site",
      input.chatClientId ?? null,
      input.attribution ? JSON.stringify(input.attribution) : null,
      input.sourceNote ?? null,
      reasons,
      input.emailUnavailable || null,
    ],
  );
  if (inserted[0]) {
    if (db && input.screenPublic && input.mailingConsent && (input.channel ?? "site") === "site" && input.email) {
      await recordMailingOptIn(db, inserted[0].id, input.email);
    }
    return { id: inserted[0].id, created: true, ...(input.screenPublic ? { review: reasons.length > 0 } : {}) };
  }

  const existing = await run<{ id: string; review: boolean }>("SELECT id, coalesce(cardinality(review_reasons),0)>0 AS review FROM requests WHERE submission_key = $1", [input.submissionKey]);
  if (!existing[0]) throw new Error("request insert conflict without existing row");
  return { id: existing[0].id, created: false, ...(input.screenPublic ? { review: existing[0].review } : {}) };
}

export async function listRequests(
  filters: RequestFilters,
): Promise<{ items: RequestListItem[]; total: number; pageCount: number }> {
  const where = buildWhere(filters);
  const order = filters.sort === "old" ? "created_at ASC, id ASC" : "created_at DESC, id DESC";
  const offset = (filters.page - 1) * PAGE_SIZE;

  const [rows, countRows] = await Promise.all([
    query<Row>(
      `SELECT ${FULL_COLUMNS} FROM requests ${where.sql} ORDER BY ${order} LIMIT ${PAGE_SIZE} OFFSET ${offset}`,
      where.params,
    ),
    query<{ count: string }>(`SELECT count(*) AS count FROM requests ${where.sql}`, where.params),
  ]);
  const total = Number(countRows[0]?.count ?? 0);
  return {
    items: rows.map(toRecord),
    total,
    pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)),
  };
}

/** Все заявки по фильтру — для выгрузки в CSV. */
export async function listRequestsForExport(filters: Pick<RequestFilters, "q" | "status" | "sort" | "progress" | "review" | "direction">): Promise<RequestRecord[]> {
  const where = buildWhere(filters);
  const order = filters.sort === "old" ? "created_at ASC, id ASC" : "created_at DESC, id DESC";
  const rows = await query<Row>(`SELECT ${FULL_COLUMNS} FROM requests ${where.sql} ORDER BY ${order}`, where.params);
  return rows.map(toRecord);
}

/** Количество заявок по этапам и всего. */
export async function countRequests(): Promise<{ total: number; byStage: Record<string, number> }> {
  const rows = await query<{ stage: string; count: string }>(
    "SELECT stage, count(*) AS count FROM requests GROUP BY stage",
  );
  const byStage: Record<string, number> = {};
  let total = 0;
  for (const row of rows) {
    byStage[row.stage] = Number(row.count);
    total += Number(row.count);
  }
  return { total, byStage };
}

export async function getRequest(id: string): Promise<RequestRecord | null> {
  if (!isUuid(id)) return null;
  const rows = await query<Row>(`SELECT ${FULL_COLUMNS} FROM requests WHERE id = $1`, [id]);
  return rows[0] ? toRecord(rows[0]) : null;
}

export async function updateRequest(id: string, changes: { status: RequestStatus; notes: string }): Promise<boolean> {
  const rows = await query<{ id: string }>(
    `WITH change AS (
       SELECT id,CASE WHEN $2='no_answer' THEN 'no_answer' ELSE coalesce(stage_before_no_answer,stage) END AS next_stage
       FROM requests WHERE id=$1 AND ($2<>'no_answer' OR stage NOT IN ('won','lost')) FOR UPDATE
     )
     UPDATE requests r SET status=$2, notes=$3, stage=change.next_stage,
       stage_before_no_answer=CASE WHEN $2='no_answer' THEN coalesce(r.stage_before_no_answer,r.stage) ELSE NULL END,
       stage_changed_at=CASE WHEN r.stage<>change.next_stage THEN now() ELSE r.stage_changed_at END, updated_at=now()
     FROM change WHERE r.id=change.id RETURNING r.id`, [id, changes.status, changes.notes],
  );
  return rows.length > 0;
}

export async function deleteRequest(id: string): Promise<boolean> {
  const rows = await query<{ id: string }>("DELETE FROM requests WHERE id = $1 RETURNING id", [id]);
  return rows.length > 0;
}

/** Заявки клиента из мессенджера — для карточки клиента. */
export async function listRequestsByChatClient(chatClientId: string): Promise<RequestListItem[]> {
  if (!isUuid(chatClientId)) return [];
  const rows = await query<Row>(
    `SELECT ${FULL_COLUMNS} FROM requests WHERE chat_client_id = $1 ORDER BY created_at DESC LIMIT 50`,
    [chatClientId],
  );
  return rows.map(toRecord);
}

// --- Работа с заявкой: статус, воронка, сделка, оплата, источник (с историей изменений) ---

export type RequestWorkChanges = {
  status: RequestStatus;
  notes: string;
  stage: RequestStage;
  lossReasonId: number | null;
  lossComment: string | null;
  assignee: string | null;
  channel: RequestChannel;
  sourceNote: string | null;
  dealAmount: string | null;
  currency: string;
  contractDate: string | null;
  paymentStatus: PaymentStatus;
  paidAmount: string | null;
  paidAt: string | null;
  directionId?: string | null;
  serviceSelection?: { slug: string; title: string };
  contact?: { name: string; phone: string; email: string; emailUnavailable: boolean };
  message?: string;
};

export class SalesWorkflowManagedError extends Error {}

/** Сохраняет изменения и записывает в историю каждое изменённое поле (кроме заметок). */
export async function updateRequestWork(id: string, changes: RequestWorkChanges, expectedRevision?: string): Promise<Date | null> {
  if (!isUuid(id)) return null;
  return withTransaction(async (db) => {
    const { rows } = await db.query<Row>(`SELECT ${FULL_COLUMNS} FROM requests WHERE id = $1 FOR UPDATE`, [id]);
    const before = rows[0];
    if (!before) return null;
    if (expectedRevision !== undefined && before.updated_at.toISOString() !== expectedRevision) {
      throw new SalesWorkflowManagedError("Карточку изменили в другом окне. Сверьте изменения с актуальной версией.");
    }
    const missed = changes.status === "no_answer";
    if (missed && isFinishedRequest(before.stage)) {
      throw new SalesWorkflowManagedError("Для завершённой сделки отметка «Не дозвонились» недоступна.");
    }
    const previousStage = before.stage_before_no_answer;
    const baseStage = previousStage ?? before.stage;
    const chosenStage = changes.stage === "no_answer" ? baseStage : changes.stage;
    const stage = missed ? "no_answer" : chosenStage;
    const stageBeforeNoAnswer = missed ? baseStage : null;
    const serviceChanged = Boolean(changes.serviceSelection && changes.serviceSelection.slug !== before.service);
    const service = changes.serviceSelection?.slug ?? before.service;
    let directionId = changes.directionId === undefined ? before.direction_id : changes.directionId;
    if (serviceChanged || (directionId === null && changes.serviceSelection?.slug)) {
      const { rows: [direction] } = await db.query<{ id: string }>(
        "SELECT id FROM sales_directions WHERE $1 <> '' AND $1 = ANY(service_slugs) ORDER BY sort,id LIMIT 1", [service],
      );
      directionId = direction?.id ?? null;
    }
    const contact = changes.contact ?? {
      name: before.name, phone: before.phone, email: before.email, emailUnavailable: Boolean(before.email_unavailable),
    };
    const message = isManualRequestContext(before.context) ? changes.message ?? before.message : before.message;
    const money = (v: string | null) => (v === null ? null : Number(v).toFixed(2));
    let paymentStatus = changes.paymentStatus;
    const managed = await db.query("SELECT responsible FROM sales_deals WHERE request_id=$1", [id]);
    if (managed.rowCount) {
      const restoringStage = before.stage === "no_answer" && chosenStage === baseStage;
      const changingStage = stage !== before.stage;
      const changingLoss = stage === "lost" &&
        (changes.lossReasonId !== before.loss_reason_id || changes.lossComment !== before.loss_comment);
      if (!missed && !restoringStage && (changingStage || changingLoss)) {
        throw new SalesWorkflowManagedError("Измените этап и причину отказа в отделе продаж.");
      }
      if (managed.rows[0]?.responsible && changes.assignee !== before.assignee) {
        throw new SalesWorkflowManagedError("Измените ответственного в отделе продаж.");
      }
      const ledger = await db.query("SELECT 1 FROM sales_payments WHERE request_id=$1 LIMIT 1", [id]);
      if (ledger.rowCount) {
        if (changes.currency !== before.currency || changes.paidAt !== before.paid_at || paymentStatus !== before.payment_status ||
            money(changes.paidAmount) !== money(before.paid_amount)) {
          throw new SalesWorkflowManagedError("Платежи ведутся в отделе продаж. Обновите карточку, если платёж уже внесён.");
        }
        paymentStatus = changes.dealAmount !== null && Number(before.paid_amount) >= Number(changes.dealAmount) ? "paid" : "partial";
      }
    }
    const { rows: [updated] } = await db.query<{ updated_at: Date }>(
      `UPDATE requests SET status = $2, notes = $3, stage = $4,
         stage_changed_at = CASE WHEN stage <> $4 THEN now() ELSE stage_changed_at END,
         loss_reason_id = $5, loss_comment = $6, assignee = $7, channel = $8, source_note = $9,
         deal_amount = $10, currency = $11, contract_date = $12, payment_status = $13, paid_amount = $14, paid_at = $15,
         direction_id = $16, service = $17, service_title = $18,
         name = $19, phone = $20, phone_digits = $21, email = $22, email_unavailable = $23, message = $24,
         stage_before_no_answer = $25, updated_at = now()
       WHERE id = $1 RETURNING updated_at`,
      [
        id,
        changes.status,
        changes.notes,
        stage,
        stage === "lost" ? changes.lossReasonId : null,
        stage === "lost" ? changes.lossComment : null,
        changes.assignee,
        changes.channel,
        changes.sourceNote,
        changes.dealAmount,
        changes.currency,
        changes.contractDate,
        paymentStatus,
        changes.paidAmount,
        changes.paidAt,
        directionId,
        service,
        changes.serviceSelection?.title ?? before.service_title,
        contact.name,
        contact.phone,
        searchDigits(contact.phone),
        contact.email,
        contact.emailUnavailable || null,
        message,
        stageBeforeNoAnswer,
      ],
    );
    await recordChanges(db, id, [
      { field: "status", oldValue: before.status, newValue: changes.status },
      { field: "stage", oldValue: before.stage, newValue: stage },
      { field: "loss_reason", oldValue: before.loss_reason_id?.toString() ?? null, newValue: stage === "lost" ? (changes.lossReasonId?.toString() ?? null) : null },
      { field: "assignee", oldValue: before.assignee, newValue: changes.assignee },
      { field: "channel", oldValue: before.channel, newValue: changes.channel },
      { field: "source_note", oldValue: before.source_note, newValue: changes.sourceNote },
      { field: "deal_amount", oldValue: money(before.deal_amount), newValue: money(changes.dealAmount) },
      { field: "currency", oldValue: before.currency, newValue: changes.currency },
      { field: "contract_date", oldValue: before.contract_date, newValue: changes.contractDate },
      { field: "payment_status", oldValue: before.payment_status, newValue: paymentStatus },
      { field: "paid_amount", oldValue: money(before.paid_amount), newValue: money(changes.paidAmount) },
      { field: "paid_at", oldValue: before.paid_at, newValue: changes.paidAt },
      { field: "direction", oldValue: before.direction_id, newValue: directionId },
      { field: "service", oldValue: before.service_title, newValue: changes.serviceSelection?.title ?? before.service_title },
    ]);
    return updated?.updated_at ?? null;
  });
}

export type LossReason = { id: number; title: string; active: boolean; sort: number };

export async function listLossReasons(includeInactive = false): Promise<LossReason[]> {
  return query<LossReason>(`SELECT id, title, active, sort FROM loss_reasons ${includeInactive ? "" : "WHERE active"} ORDER BY sort, id`);
}

export async function saveLossReason(input: { id?: number; title: string; active: boolean; sort: number }): Promise<void> {
  if (input.id) await query("UPDATE loss_reasons SET title = $2, active = $3, sort = $4 WHERE id = $1", [input.id, input.title, input.active, input.sort]);
  else await query("INSERT INTO loss_reasons (title, active, sort) VALUES ($1, $2, $3)", [input.title, input.active, input.sort]);
}

/** Распределение заявок по ответственным — для фильтра аналитики. */
export async function listAssignees(): Promise<string[]> {
  const rows = await query<{ assignee: string }>("SELECT DISTINCT assignee FROM requests WHERE assignee IS NOT NULL AND assignee <> '' ORDER BY assignee LIMIT 100");
  return rows.map((r) => r.assignee);
}
