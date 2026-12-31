import "server-only";
import type { PoolClient } from "pg";
import { query, withTransaction } from "@/lib/db";
import { recordChanges } from "@/lib/requests/history";
import { isFinishedRequest, type OpenRequestStage, type RequestChannel, type RequestStage } from "@/lib/requests/funnel";
import type { RequestStatus } from "@/lib/requests/statuses";
import { addWorkMinutes, calendarFollowup, workdayDeadline, type SalesCalendar } from "./calendar";
import { accountNames, allowsSalesTransition, isClosedSale, legacyStage, missingStageFields, salesFromLegacy,
  type SalesAccount, type SalesDetails, type SalesStage, type TaskKind } from "./rules";

export const salesPath = "/admin/otdel-prodazh";
export class SalesError extends Error {}

export type Deal = {
  request_id: string; revision: number; stage: SalesStage; details: SalesDetails; responsible: SalesAccount | null;
  coordinator: SalesAccount | null; next_at: Date | null; next_action: string; first_contact_at: Date | null;
  qualified_at: Date | null; assigned_at: Date | null; accepted_at: Date | null; handoff_return: string | null;
  no_contact: boolean; manager_loss: boolean; related_request: string | null;
  relation: "duplicate" | "new_task" | null; won_at: Date | null;
};
type LockedRequest = {
  id: string; stage: RequestStage; stage_before_no_answer: OpenRequestStage | null; status: RequestStatus; channel: RequestChannel; created_at: Date;
  contract_date: string | null; deal_amount: string | null; assignee: string | null;
};
export type SalesTask = {
  key: string; kind: TaskKind; label: string; due_at: Date; completed_at: Date | null; cancelled_at: Date | null;
};
export type SalesProposal = {
  version: number; template: string; fields: Record<string, string>; body: string; complete: boolean;
  created_at: Date; sent_at: Date | null; sent_channel: string | null; actor: SalesAccount;
};

export async function getSalesCalendar(db?: PoolClient): Promise<SalesCalendar | null> {
  const sql = "SELECT value FROM app_settings WHERE key = 'sales_calendar'";
  const [row] = db ? (await db.query<{ value: SalesCalendar }>(sql)).rows : await query<{ value: SalesCalendar }>(sql);
  return row?.value ?? null;
}

export async function saveSalesCalendar(data: Omit<SalesCalendar, "enabledAt">) {
  await query(`INSERT INTO app_settings (key, value)
    VALUES ('sales_calendar', $1::jsonb || jsonb_build_object('enabledAt', now()))
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value || jsonb_build_object('enabledAt', app_settings.value->'enabledAt')`,
  [JSON.stringify(data)]);
}

export async function getSalesDeal(id: string) {
  return (await query<Deal>("SELECT * FROM sales_deals WHERE request_id=$1", [id]))[0] ?? null;
}

async function lockRequest(db: PoolClient, id: string) {
  const [request] = (await db.query<LockedRequest>(
    "SELECT id, stage, stage_before_no_answer, status, channel, created_at, contract_date::text, deal_amount, assignee FROM requests WHERE id=$1 FOR UPDATE", [id],
  )).rows;
  if (!request) throw new SalesError("Заявка не найдена.");
  return request;
}

async function lockDeal(db: PoolClient, id: string) {
  const request = await lockRequest(db, id);
  const [deal] = (await db.query<Deal>("SELECT * FROM sales_deals WHERE request_id=$1 FOR UPDATE", [id])).rows;
  if (!deal) throw new SalesError("Откройте сделку в отделе продаж.");
  return { request, deal };
}

export async function logSalesEvent(db: PoolClient, id: string, actor: SalesAccount | "system", kind: string, note: string) {
  await db.query("INSERT INTO sales_events(request_id,actor,kind,note) VALUES ($1,$2,$3,$4)", [id, actor, kind, note]);
}

async function addTask(db: PoolClient, id: string, key: string, kind: TaskKind, due: Date, label: string) {
  await db.query(`INSERT INTO sales_tasks (request_id,key,kind,due_at,label) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (request_id,key) DO UPDATE SET due_at=EXCLUDED.due_at, label=EXCLUDED.label
      WHERE sales_tasks.completed_at IS NULL AND sales_tasks.cancelled_at IS NULL`, [id, key, kind, due, label]);
}

function firstDeadline(request: LockedRequest, calendar: SalesCalendar) {
  const minutes = request.channel === "phone" ? calendar.phone : request.channel === "site" ? calendar.site : calendar.messages;
  return addWorkMinutes(request.created_at, minutes, calendar);
}

async function advanceRequest(db: PoolClient, request: LockedRequest, stage: RequestStage, reason: number | null = null, comment: string | null = null) {
  const status = request.status === "no_answer" ? "in_progress" : request.status;
  await db.query(`UPDATE requests SET stage=$2, stage_changed_at=CASE WHEN stage<>$2 THEN now() ELSE stage_changed_at END,
    loss_reason_id=$3, loss_comment=$4, status=$5, stage_before_no_answer=NULL, updated_at=now() WHERE id=$1`,
  [request.id, stage, reason, comment, status]);
  await recordChanges(db, request.id, [
    { field: "stage", oldValue: request.stage, newValue: stage },
    { field: "status", oldValue: request.status, newValue: status },
  ]);
}

async function insertDeal(db: PoolClient, request: LockedRequest, actor: SalesAccount | "system", calendar: SalesCalendar | null) {
  const stage = salesFromLegacy[request.stage_before_no_answer ?? request.stage];
  const next = calendar && stage === "new" ? firstDeadline(request, calendar) : null;
  const [inserted] = (await db.query(`INSERT INTO sales_deals (request_id,stage,next_at,next_action)
    VALUES ($1,$2,$3,$4) ON CONFLICT (request_id) DO NOTHING RETURNING request_id`, [request.id, stage, next, next ? "Первый контакт" : ""])).rows;
  if (!inserted) return;
  if (next) await addTask(db, request.id, "first", "first", next, "Первый контакт");
  await logSalesEvent(db, request.id, actor, "opened", "Карточка отдела продаж создана из заявки.");
}

export async function openSalesDeal(id: string, actor: SalesAccount) {
  await withTransaction(async db => {
    const request = await lockRequest(db, id);
    await insertDeal(db, request, actor, await getSalesCalendar(db));
  });
}

export async function syncNewSalesDeals() {
  const calendar = await getSalesCalendar();
  if (!calendar) return;
  const pending = await query<{ id: string }>(`SELECT r.id FROM requests r WHERE r.created_at >= $1 AND r.stage='request'
    AND (coalesce(cardinality(r.review_reasons),0)=0 OR r.review_completed_at IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM sales_deals d WHERE d.request_id=r.id) ORDER BY r.created_at LIMIT 25`, [calendar.enabledAt]);
  for (const { id } of pending) {
    await withTransaction(async db => {
      const [request] = (await db.query<LockedRequest>(
        "SELECT id,stage,stage_before_no_answer,status,channel,created_at,contract_date::text,deal_amount,assignee FROM requests WHERE id=$1 FOR UPDATE", [id],
      )).rows;
      if (request?.stage === "request") await insertDeal(db, request, "system", calendar);
    });
  }
}

const legacyLoss: Record<string, string> = {
  Конкурент: "Выбрал конкурента", "Нет связи": "Не удалось связаться", "Вне компетенции": "Услуга не подходит", Иное: "Другое",
};

type DealChanges = {
  revision: number; stage: SalesStage; detail: SalesDetails; responsible: SalesAccount | null; coordinator: SalesAccount | null;
  nextAt: Date | null; nextAction: string; lossReason: string; lossComment: string; exception: string; noContact: boolean;
  managerLoss: boolean | null; relation: Deal["relation"]; related: string | null;
};

export async function saveSalesDeal(id: string, actor: SalesAccount, input: DealChanges) {
  await withTransaction(async db => {
    if (input.related) await db.query("SELECT pg_advisory_xact_lock(4812302)");
    const { request, deal } = await lockDeal(db, id);
    if (deal.revision !== input.revision) throw new SalesError("Сделка уже изменена. Обновите карточку.");
    if (input.related === id) throw new SalesError("Выберите другую заявку.");
    if (input.related) {
      const linked = await db.query("SELECT id FROM requests WHERE id=$1", [input.related]);
      if (!linked.rowCount) throw new SalesError("Связанная заявка не найдена.");
      // Все заявки остаются на месте. Дубль исключается только из воронки отдела продаж.
      const cycle = await db.query(`WITH RECURSIVE chain(id) AS (
          SELECT $1::uuid UNION SELECT d.related_request FROM sales_deals d JOIN chain c ON c.id=d.request_id WHERE d.related_request IS NOT NULL
        ) SELECT 1 FROM chain WHERE id=$2`, [input.related, id]);
      if (cycle.rowCount) throw new SalesError("Нельзя создать циклическую связь заявок.");
    }
    const duplicate = input.relation === "duplicate" && Boolean(input.related);
    if (duplicate && (input.stage !== deal.stage || isClosedSale(deal.stage))) throw new SalesError("Объединяйте открытые обращения без смены этапа.");
    const reopening = isClosedSale(deal.stage) && input.stage !== deal.stage;
    const moved = deal.stage !== input.stage;
    const changesCoordinator = deal.coordinator !== input.coordinator;
    const managerLoss = actor === "primary" ? Boolean(input.managerLoss) : deal.manager_loss;
    if ((reopening || input.exception ||
        (deal.assigned_at && changesCoordinator)) && actor !== "primary") {
      throw new SalesError("Это действие доступно руководителю.");
    }
    if (reopening && !input.exception) throw new SalesError("Для повторного открытия укажите обоснование.");
    if (moved && input.stage === "proposal_sent") throw new SalesError("Зафиксируйте отправку из сохранённой версии КП.");
    if (!allowsSalesTransition(deal.stage, input.stage) && !input.exception) throw new SalesError("Этот переход требует предыдущего этапа или обоснования руководителя.");
    if (managerLoss && input.stage !== "lost") throw new SalesError("Подтверждённую потерю можно указать только для проигранной сделки.");
    if (input.stage === "lost" && moved && (!input.lossReason || !input.lossComment)) {
      throw new SalesError("Укажите причину отказа и комментарий.");
    }
    if (input.stage === "won" && moved && !input.coordinator) throw new SalesError("Назначьте координатора.");
    const [quote] = (await db.query<{ complete: boolean; sent_at: Date | null }>(
      "SELECT complete,sent_at FROM sales_proposals WHERE request_id=$1 ORDER BY version DESC LIMIT 1", [id],
    )).rows;
    if (!duplicate && (moved || input.stage !== "new" && !isClosedSale(input.stage))) {
      const missing = missingStageFields(input.stage, {
        detail: input.detail, responsible: input.responsible, nextAt: input.nextAt, nextAction: input.nextAction,
        firstContact: Boolean(deal.first_contact_at), proposal: Boolean(quote?.complete), sentProposal: Boolean(quote?.sent_at),
        contractDate: request.contract_date, amount: request.deal_amount, coordinator: input.coordinator,
        lossReason: input.lossReason, lossComment: input.lossComment, noContact: input.noContact,
      });
      if (missing.length && !input.exception) throw new SalesError("Заполните: " + missing.join(", ") + ".");
    }
    if (!duplicate && !input.noContact && !isClosedSale(input.stage) &&
        (moved || deal.next_at?.getTime() !== input.nextAt?.getTime()) && input.nextAt && input.nextAt.getTime() <= Date.now() && !input.exception) {
      throw new SalesError("Укажите будущий срок для нового действия.");
    }
    const assignment = input.stage === "won" && (moved || changesCoordinator);
    const [updated] = (await db.query<Deal>(`UPDATE sales_deals SET stage=$2,details=$3,responsible=$4,coordinator=$5,
        next_at=$6,next_action=$7,no_contact=$8,manager_loss=$9,related_request=$10,relation=$11,
        qualified_at=CASE WHEN $2='qualification' THEN coalesce(qualified_at,now()) ELSE qualified_at END,
        assigned_at=CASE WHEN $12 THEN now() WHEN $2<>'won' THEN NULL ELSE assigned_at END,
        accepted_at=CASE WHEN $12 OR $2<>'won' THEN NULL ELSE accepted_at END,
        handoff_return=CASE WHEN $12 OR $2<>'won' THEN NULL ELSE handoff_return END,
        won_at=CASE WHEN $2='won' THEN coalesce(won_at,now()) ELSE NULL END,
        revision=revision+1 WHERE request_id=$1 RETURNING *`, [
      id, input.stage, JSON.stringify(input.detail), input.responsible, input.coordinator,
      duplicate || isClosedSale(input.stage) || input.noContact ? null : input.nextAt,
      duplicate || isClosedSale(input.stage) || input.noContact ? "" : input.nextAction,
      input.noContact, managerLoss, input.related, input.related ? input.relation : null, assignment,
    ])).rows;
    if (moved) {
      let reason: number | null = null;
      if (input.stage === "lost") {
        const title = legacyLoss[input.lossReason] ?? input.lossReason;
        await db.query("INSERT INTO loss_reasons(title,sort) VALUES ($1,90) ON CONFLICT(title) DO NOTHING", [title]);
        const [row] = (await db.query<{ id: number }>("SELECT id FROM loss_reasons WHERE title=$1", [title])).rows;
        reason = row?.id ?? null;
      }
      await advanceRequest(db, request, legacyStage[input.stage], reason, reason ? input.lossComment : null);
      await logSalesEvent(db, id, actor, "stage", `${deal.stage} → ${input.stage}${reason ? ": " + input.lossReason + " · " + input.lossComment : ""}`);
    }
    if (input.responsible !== deal.responsible) {
      const assignee = input.responsible ? accountNames[input.responsible] : null;
      await db.query("UPDATE requests SET assignee=$2,updated_at=now() WHERE id=$1", [id, assignee]);
      await recordChanges(db, id, [{ field: "assignee", oldValue: request.assignee, newValue: assignee }]);
    }
    if (input.exception) await logSalesEvent(db, id, actor, "exception", input.exception);
    if (managerLoss !== deal.manager_loss) await logSalesEvent(db, id, actor, "loss_review", managerLoss ? "Руководитель подтвердил потерю по вине менеджера." : "Отметка о вине менеджера снята.");
    if (input.noContact !== deal.no_contact) await logSalesEvent(db, id, actor, "contact_policy", input.noContact ? "Клиент попросил прекратить касания." : "Касания снова допустимы.");
    if (input.related !== deal.related_request || input.relation !== deal.relation) await logSalesEvent(db, id, actor, "link", input.related ? (duplicate ? "Дубль связан с исходной сделкой." : "Новая задача связана с предыдущей заявкой.") : "Связь заявок снята.");
    if (duplicate || isClosedSale(input.stage) || input.noContact) {
      await db.query("UPDATE sales_tasks SET cancelled_at=now() WHERE request_id=$1 AND completed_at IS NULL AND cancelled_at IS NULL AND kind<>'handoff'", [id]);
    } else if (updated?.next_at && (moved || deal.next_at?.getTime() !== updated.next_at.getTime() || deal.next_action !== input.nextAction || deal.no_contact) &&
               !(input.stage === "new" && input.nextAction === "Первый контакт" && !deal.first_contact_at)) {
      await db.query("UPDATE sales_tasks SET cancelled_at=now() WHERE request_id=$1 AND kind IN ('next','documents','deferred') AND completed_at IS NULL AND cancelled_at IS NULL", [id]);
      const kind = input.stage === "documents" ? "documents" : input.stage === "deferred" ? "deferred" : "next";
      await addTask(db, id, "next:" + updated.revision, kind, updated.next_at, input.nextAction);
    }
    if (assignment && updated) {
      await completeOrCancelHandoff(db, id, false);
      const calendar = await getSalesCalendar(db);
      if (calendar) await addTask(db, id, "handoff:" + updated.revision, "handoff", addWorkMinutes(new Date(), calendar.handoff, calendar), "Передача координатору");
      await logSalesEvent(db, id, actor, "handoff", "Заказ передан координатору.");
    }
    if (reopening) await completeOrCancelHandoff(db, id, false);
    await logSalesEvent(db, id, actor, "details", "Поля сделки сохранены.");
  });
}

async function completeOrCancelHandoff(db: PoolClient, id: string, complete: boolean) {
  await db.query(`UPDATE sales_tasks SET ${complete ? "completed_at" : "cancelled_at"}=now()
    WHERE request_id=$1 AND kind='handoff' AND completed_at IS NULL AND cancelled_at IS NULL`, [id]);
}

export async function handoffDecision(id: string, actor: SalesAccount, accept: boolean, note: string) {
  await withTransaction(async db => {
    const { deal } = await lockDeal(db, id);
    if (deal.coordinator !== actor || deal.stage !== "won" || !deal.assigned_at || deal.accepted_at ||
        deal.handoff_return || (deal.relation === "duplicate" && deal.related_request)) {
      throw new SalesError("Передача недоступна для вашей учётной записи.");
    }
    await db.query(`UPDATE sales_deals SET accepted_at=CASE WHEN $2 THEN now() END,
      handoff_return=CASE WHEN $2 THEN NULL ELSE $3 END,revision=revision+1 WHERE request_id=$1`, [id, accept, note]);
    await completeOrCancelHandoff(db, id, accept);
    await logSalesEvent(db, id, actor, accept ? "accepted" : "returned", accept ? "Заказ принят координатором." : note);
  });
}

export async function resubmitHandoff(id: string, actor: SalesAccount) {
  await withTransaction(async db => {
    const { deal } = await lockDeal(db, id);
    if (deal.stage !== "won" || !deal.handoff_return || !deal.coordinator || !deal.details.handoff) throw new SalesError("Нет передачи на уточнении.");
    await db.query("UPDATE sales_deals SET assigned_at=now(),handoff_return=NULL,revision=revision+1 WHERE request_id=$1", [id]);
    const calendar = await getSalesCalendar(db);
    if (calendar) await addTask(db, id, "handoff:" + (deal.revision + 1), "handoff", addWorkMinutes(new Date(), calendar.handoff, calendar), "Повторная передача");
    await logSalesEvent(db, id, actor, "handoff", "Заказ повторно передан координатору.");
  });
}

export async function scheduleQuote(id: string, actor: SalesAccount, complex: boolean, agreed: Date | null) {
  await withTransaction(async db => {
    const { deal } = await lockDeal(db, id);
    const calendar = await getSalesCalendar(db);
    if (isClosedSale(deal.stage) || deal.no_contact || deal.relation === "duplicate" && deal.related_request) throw new SalesError("Сделка не принимает новые задачи.");
    if (!agreed && !calendar) throw new SalesError("Укажите согласованный срок или утвердите календарь.");
    const at = new Date();
    const due = agreed ?? (complex ? workdayDeadline(at, calendar!.complexQuoteDays, calendar!, true)
      : addWorkMinutes(at, calendar!.standardQuote, calendar!));
    if (due <= at) throw new SalesError("Срок должен быть в будущем.");
    await addTask(db, id, "quote:" + deal.revision, "quote", due, complex ? "Подготовить сложное КП" : "Подготовить стандартное КП");
    await logSalesEvent(db, id, actor, "task", "Исходные данные для КП получены.");
  });
}

export async function registerContact(id: string, actor: SalesAccount, outcome: "reached" | "no_answer", note: string) {
  await withTransaction(async db => {
    const { request, deal } = await lockDeal(db, id);
    if (isClosedSale(deal.stage) || deal.no_contact || deal.relation === "duplicate" && deal.related_request) throw new SalesError("Сделка не принимает новые касания.");
    const { count } = (await db.query<{ count: number }>(`SELECT count(*)::int AS count FROM sales_events
      WHERE request_id=$1 AND kind IN ('reached','no_answer') AND id > coalesce(
        (SELECT max(id) FROM sales_events WHERE request_id=$1 AND kind='reached'), 0)`, [id])).rows[0]!;
    await db.query("UPDATE sales_deals SET first_contact_at=coalesce(first_contact_at,now()),revision=revision+1 WHERE request_id=$1", [id]);
    await db.query("UPDATE sales_tasks SET completed_at=now() WHERE request_id=$1 AND kind='first' AND completed_at IS NULL AND cancelled_at IS NULL", [id]);
    await logSalesEvent(db, id, actor, outcome, note);
    if (outcome === "no_answer" && request.stage !== "no_answer" && !isFinishedRequest(request.stage)) {
      await db.query(`UPDATE requests SET status='no_answer',stage='no_answer',stage_before_no_answer=stage,
        stage_changed_at=now(),updated_at=now() WHERE id=$1`, [id]);
      await recordChanges(db, id, [
        { field: "status", oldValue: request.status, newValue: "no_answer" },
        { field: "stage", oldValue: request.stage, newValue: "no_answer" },
      ]);
    } else if (outcome === "reached" && request.stage === "no_answer") {
      await advanceRequest(db, request, request.stage_before_no_answer ?? legacyStage[deal.stage]);
    }
    const calendar = await getSalesCalendar(db);
    if (outcome === "reached") {
      await db.query("UPDATE sales_tasks SET cancelled_at=now() WHERE request_id=$1 AND kind='callback' AND completed_at IS NULL AND cancelled_at IS NULL", [id]);
    } else {
      await db.query(`UPDATE sales_tasks SET completed_at=now() WHERE (request_id,key) IN (
        SELECT request_id,key FROM sales_tasks WHERE request_id=$1 AND kind='callback' AND due_at<=now()
        AND completed_at IS NULL AND cancelled_at IS NULL ORDER BY due_at LIMIT 1)`, [id]);
      if (calendar && count < 2) {
        const at = new Date();
        const due = count === 0 ? addWorkMinutes(at, calendar.phone, calendar) : workdayDeadline(at, 1, calendar);
        await addTask(db, id, "callback:" + deal.revision, "callback", due, "Повторить звонок");
      }
    }
    if (deal.next_action === "Первый контакт") await updateNextFromTasks(db, id);
  });
}

async function updateNextFromTasks(db: PoolClient, id: string) {
  const [next] = (await db.query<{ due_at: Date; label: string }>(`SELECT due_at,label FROM sales_tasks
    WHERE request_id=$1 AND kind<>'handoff' AND completed_at IS NULL AND cancelled_at IS NULL ORDER BY due_at LIMIT 1`, [id])).rows;
  await db.query("UPDATE sales_deals SET next_at=$2,next_action=$3,revision=revision+1 WHERE request_id=$1",
    [id, next?.due_at ?? null, next?.label ?? ""]);
}

export async function completeTask(id: string, actor: SalesAccount, key: string, note: string) {
  await withTransaction(async db => {
    const { deal } = await lockDeal(db, id);
    const { rows: [task] } = await db.query<{ due_at: Date }>(`UPDATE sales_tasks SET completed_at=now() WHERE request_id=$1 AND key=$2
      AND kind NOT IN ('first','handoff') AND completed_at IS NULL AND cancelled_at IS NULL RETURNING due_at`, [id, key]);
    if (!task) throw new SalesError("Задача уже закрыта или недоступна.");
    if (deal.next_at?.getTime() === task.due_at.getTime()) await updateNextFromTasks(db, id);
    await logSalesEvent(db, id, actor, "task", note);
  });
}

export async function storeProposal(id: string, actor: SalesAccount, template: string, fields: Record<string,string>, body: string, complete: boolean) {
  return withTransaction(async db => {
    const { deal } = await lockDeal(db, id);
    if (isClosedSale(deal.stage) || deal.relation === "duplicate" && deal.related_request) throw new SalesError("Сделка закрыта.");
    const { version } = (await db.query<{ version: number }>(
      "SELECT coalesce(max(version),0)+1 AS version FROM sales_proposals WHERE request_id=$1", [id],
    )).rows[0]!;
    await db.query("INSERT INTO sales_proposals (request_id,version,actor,template,fields,body,complete) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [id, version, actor, template, JSON.stringify(fields), body, complete]);
    if (complete) await db.query(`UPDATE sales_tasks SET completed_at=now()
      WHERE request_id=$1 AND kind='quote' AND completed_at IS NULL AND cancelled_at IS NULL`, [id]);
    await logSalesEvent(db, id, actor, "proposal", "Сохранена версия КП № " + version);
    return version;
  });
}

export async function markProposalSent(id: string, actor: SalesAccount, version: number, channel: string, agreed: Date | null, sentDate?: Date | null) {
  await withTransaction(async db => {
    const { deal, request } = await lockDeal(db, id);
    if (isClosedSale(deal.stage) || deal.no_contact || deal.relation === "duplicate" && deal.related_request) throw new SalesError("Касания по сделке прекращены.");
    if (!["proposal_ready", "proposal_sent", "negotiation"].includes(deal.stage)) throw new SalesError("Сначала переведите сделку в этап «КП подготовлено».");
    if (!deal.responsible || !deal.details.approvals) throw new SalesError("Назначьте ответственного и зафиксируйте согласование КП в сделке.");
    const calendar = await getSalesCalendar(db);
    if (!calendar && !agreed) throw new SalesError("Укажите дату следующего контакта или утвердите календарь.");
    const now = new Date();
    const sentAt = sentDate ?? now;
    if (sentAt > now) throw new SalesError("Время фактической отправки не может быть в будущем.");
    if (agreed && agreed <= now) throw new SalesError("Дата следующего контакта должна быть в будущем.");
    const saved = await db.query(`UPDATE sales_proposals SET sent_at=$3,sent_channel=$4 WHERE request_id=$1 AND version=$2
      AND sent_at IS NULL AND complete AND created_at <= date_trunc('minute',$3::timestamptz)+interval '1 minute'
      AND version=(SELECT max(version) FROM sales_proposals WHERE request_id=$1)`, [id, version, sentAt, channel]);
    if (!saved.rowCount) throw new SalesError("Можно отметить отправку только последней заполненной версии, один раз.");
    const next = agreed ?? workdayDeadline(sentAt, 1, calendar!);
    await db.query(`UPDATE sales_tasks SET cancelled_at=now() WHERE request_id=$1 AND kind IN ('followup','next')
      AND completed_at IS NULL AND cancelled_at IS NULL`, [id]);
    await addTask(db, id, `proposal:${version}:first`, "followup", next, "Связаться после КП");
    for (const days of calendar?.followDays ?? []) {
      const due = calendarFollowup(sentAt, days, calendar!);
      if (due <= next) continue;
      const exists = await db.query(`SELECT 1 FROM sales_tasks WHERE request_id=$1 AND kind='followup'
         AND due_at=$2 AND cancelled_at IS NULL AND completed_at IS NULL`, [id, due]);
      if (!exists.rowCount) await addTask(db, id, `proposal:${version}:day:${days}`, "followup", due, `Касание после КП · день ${days}`);
    }
    await db.query(`UPDATE sales_deals SET stage='proposal_sent', next_at=$2, next_action='Связаться после КП',
       revision=revision+1 WHERE request_id=$1`, [id, next]);
    await advanceRequest(db, request, "negotiation");
    await logSalesEvent(db, id, actor, "sent", `Зафиксирована отправка КП № ${version} · ${channel}.`);
  });
}

export async function listSalesPayments(id: string) {
  return query<{ reference: string; day: string; amount: string; currency: string }>(
    "SELECT reference,paid_on::text AS day,amount::text,currency FROM sales_payments WHERE request_id=$1 ORDER BY paid_on DESC,reference", [id],
  );
}

export async function recordSalesPayment(id: string, actor: SalesAccount, input: {reference: string; date: string; amount: string}) {
  await withTransaction(async db => {
    const { deal } = await lockDeal(db, id);
    if (deal.stage === "lost" || deal.relation === "duplicate" && deal.related_request) throw new SalesError("Укажите оплату в действующей сделке.");
    const row = (await db.query<{
      currency: string; paid_amount: string | null; paid_at: string | null; payment_status: string; deal_amount: string | null;
    }>("SELECT currency,paid_amount,paid_at::text,payment_status,deal_amount FROM requests WHERE id=$1", [id])).rows[0]!;
    const [existing] = (await db.query<{ amount: string; day: string }>(
      "SELECT amount,paid_on::text AS day FROM sales_payments WHERE request_id=$1 AND reference=$2", [id,input.reference],
    )).rows;
    if (existing) {
      if (existing.amount === input.amount && existing.day === input.date) return;
      throw new SalesError("Платёж с таким идентификатором уже записан.");
    }
    const count = (await db.query("SELECT 1 FROM sales_payments WHERE request_id=$1 LIMIT 1",[id])).rowCount;
    if (!count && row.payment_status !== "none" && Number(row.paid_amount) > 0) {
      if (!row.paid_at) throw new SalesError("Уточните дату ранее поступившей оплаты в исходной заявке.");
      await db.query(`INSERT INTO sales_payments(request_id,reference,paid_on,amount,currency,actor)
        VALUES ($1,'@legacy',$2,$3,$4,'system')`, [id,row.paid_at,row.paid_amount,row.currency]);
    }
    await db.query(`INSERT INTO sales_payments(request_id,reference,paid_on,amount,currency,actor)
      VALUES ($1,$2,$3,$4,$5,$6)`, [id,input.reference,input.date,input.amount,row.currency,actor]);
    const total = (await db.query<{ amount: string; day: string }>(
      "SELECT sum(amount)::text AS amount,max(paid_on)::text AS day FROM sales_payments WHERE request_id=$1", [id],
    )).rows[0]!;
    const paymentStatus = row.deal_amount !== null && Number(total.amount) >= Number(row.deal_amount) ? "paid" : "partial";
    await db.query("UPDATE requests SET payment_status=$2,paid_amount=$3,paid_at=$4,updated_at=now() WHERE id=$1",
      [id,paymentStatus,total.amount,total.day]);
    await recordChanges(db,id,[
      {field:"payment_status",oldValue:row.payment_status,newValue:paymentStatus},
      {field:"paid_amount",oldValue:row.paid_amount,newValue:total.amount},
      {field:"paid_at",oldValue:row.paid_at,newValue:total.day},
    ]);
    await logSalesEvent(db,id,actor,"payment",`Поступление по данным учёта · ${input.reference} · ${input.amount} ${row.currency} · ${input.date}.`);
  });
}
