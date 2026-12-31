"use client";

import { useActionState, useState } from "react";
import { Loader2 } from "lucide-react";
import { saveRequest, type ActionState } from "@/app/admin/actions";
import { CURRENCIES, isFinishedRequest, isManualRequestContext, paymentStatuses, requestChannels, requestStages } from "@/lib/requests/funnel";
import { processingStatus, requestStatuses, NOTES_MAX_LENGTH, type ProcessingStatus } from "@/lib/requests/statuses";
import type { RequestRecord } from "@/lib/requests/repository";
import { ActionMessage } from "@/components/admin/RequestEditor";
import { RequestEmailFields } from "./ManualRequestForm";
import { requestDirection, requestDirections, unnamedRequest } from "@/lib/requests/directions";
import { buttonClass } from "@/components/ui/Button";

const initial: ActionState = { status: "idle" };
const control =
  "mt-1.5 block w-full min-w-0 rounded-[var(--radius-control)] border border-line-strong bg-white px-3.5 py-2.5 text-[0.9375rem] text-ink focus:border-dark focus:outline-none";
const label = "block min-w-0 text-[0.875rem] font-medium text-ink";

function Fieldset({ legend, children }: { legend: string; children: React.ReactNode }) {
  return (
    <fieldset className="min-w-0 space-y-3 border-t border-line pt-4">
      <legend className="pr-2 text-[0.8125rem] font-medium tracking-wide text-muted uppercase">{legend}</legend>
      {children}
    </fieldset>
  );
}

/** Работа с заявкой: статус, ответственный, этап воронки, сделка, оплата, источник, заметки. */
export function RequestWorkForm({
  request,
  lossReasons,
  assignees,
  salesManaged = false, salesAssigned = false, salesPayments = false, salesAccess,
}: {
  request: RequestRecord;
  lossReasons: { id: number; title: string }[];
  assignees: string[];
  salesManaged?: boolean;
  salesAssigned?: boolean;
  salesPayments?: boolean;
  salesAccess: boolean;
}) {
  const [state, action, pending] = useActionState(saveRequest, initial);
  const [status, setStatus] = useState(processingStatus(request.status));
  const [stage, setStage] = useState(request.stageBeforeNoAnswer ?? request.stage);
  const missed = status === "no_answer";
  const shownStage = missed ? "no_answer" : stage;
  const [payment, setPayment] = useState(request.paymentStatus);
  const activeService = requestDirection(request.service);
  const historical = !activeService || (!request.service && !["", "Не выбрано", "Не указано"].includes(request.serviceTitle));

  return (
    <form action={action} className="@container space-y-4">
      <input type="hidden" name="id" value={request.id} />
      <div className="grid items-start gap-4 lg:grid-cols-2 lg:gap-x-6">
        <div className="min-w-0 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={label}>
              Статус обработки
              <select name="status" value={status} onChange={event => setStatus(event.target.value as ProcessingStatus)}
                className={`${control} ${missed ? "border-yellow-400 bg-yellow-50 text-yellow-950" : ""}`}>
                {requestStatuses.map((s) => (
                  <option key={s.value} value={s.value} disabled={s.value === "no_answer" && isFinishedRequest(request.stage)}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <label className={label}>
              Ответственный
              <input name="assignee" list="assignees" maxLength={100} defaultValue={request.assignee ?? ""} readOnly={salesAssigned} placeholder="Имя сотрудника" className={control} />
              <datalist id="assignees">
                {assignees.map((a) => (
                  <option key={a} value={a} />
                ))}
              </datalist>
            </label>
          </div>

          <Fieldset legend="Этап заявки">
            {salesManaged ? (
              <div className="space-y-2 text-sm">
                <input type="hidden" name="stage" value={request.stage} />
                <input type="hidden" name="lossReasonId" value={request.lossReasonId ?? ""} />
                <input type="hidden" name="lossComment" value={request.lossComment ?? ""} />
                <p className={missed ? "font-medium text-yellow-900" : undefined}>{requestStages.find(item => item.value === shownStage)?.label}</p>
                {salesAccess && <a className="text-link" href={`/admin/otdel-prodazh/${request.id}`}>Управлять этапом в отделе продаж</a>}
              </div>
            ) : <>
            <label className={label}>
              Этап
              {missed && <input type="hidden" name="stage" value="no_answer" />}
              <select name={missed ? undefined : "stage"} value={shownStage} disabled={missed}
                onChange={(e) => setStage(e.target.value as typeof stage)}
                className={`${control} ${missed ? "disabled:border-yellow-400 disabled:bg-yellow-50 disabled:text-yellow-950" : ""}`}>
                {requestStages.map((s) => (
                  <option key={s.value} value={s.value} disabled={s.value === "no_answer"}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            {shownStage === "lost" ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <label className={label}>
                  Причина потери
                  <select name="lossReasonId" defaultValue={request.lossReasonId ?? ""} required className={control}>
                    <option value="">Выберите…</option>
                    {lossReasons.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.title}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={label}>
                  Комментарий
                  <input name="lossComment" maxLength={500} defaultValue={request.lossComment ?? ""} className={control} />
                </label>
              </div>
            ) : null}
            </>}
          </Fieldset>

        </div>

        <Fieldset legend="Контакты и направление">
          <div className="grid items-start gap-3 sm:grid-cols-2">
            <label className={label}>Имя клиента
              <input name="name" defaultValue={request.name === unnamedRequest ? "" : request.name} maxLength={100} className={control} />
            </label>
            <label className={label}>Телефон
              <input name="phone" type="tel" defaultValue={request.phone} maxLength={30} className={control} />
            </label>
            <RequestEmailFields email={request.email} unavailable={request.emailUnavailable} />
            <label className={label}>Направление заявки
              <select name="service" defaultValue={historical ? "keep" : request.service} className={control}>
                {historical && <option value="keep">Сохранить прежнее направление</option>}
                <option value="">Не выбрано</option>
                {requestDirections.map(item => <option key={item.slug} value={item.slug}>{item.title}</option>)}
              </select>
            </label>
          </div>
          {isManualRequestContext(request.context) && <label className={label}>
            Суть обращения
            <textarea name="message" maxLength={3000} rows={3} defaultValue={request.message} className={`${control} resize-y`} />
          </label>}
        </Fieldset>

        <div className="min-w-0 space-y-4">
          <Fieldset legend="Сделка">
            <div className="grid gap-3 @sm:grid-cols-2 @lg:grid-cols-3">
              <label className={label}>
                Сумма по договору
                <input name="dealAmount" inputMode="decimal" defaultValue={request.dealAmount ?? ""} placeholder="0" className={control} />
              </label>
              <label className={label}>
                Валюта
                {salesPayments ? <input name="currency" value={request.currency} readOnly className={control} /> : <select name="currency" defaultValue={request.currency} className={control}>
                  {CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>}
              </label>
              <label className={label}>
                Дата договора
                <input name="contractDate" type="date" defaultValue={request.contractDate ?? ""} className={control} />
              </label>
            </div>
            <p className="text-[0.8125rem] text-muted">Сумма по договору — договорная стоимость; выручка считается только по полученной оплате.</p>
          </Fieldset>

          <Fieldset legend="Оплата">
            <div className="grid gap-3 @sm:grid-cols-2 @lg:grid-cols-3">
              <label className={label}>
                Статус оплаты
                {salesPayments ? <input type="hidden" name="paymentStatus" value={request.paymentStatus} /> : null}
                <select name={salesPayments ? undefined : "paymentStatus"} value={salesPayments ? request.paymentStatus : payment}
                  disabled={salesPayments} onChange={(e) => setPayment(e.target.value as typeof payment)} className={control}>
                  {paymentStatuses.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className={label}>
                Получено
                <input name="paidAmount" inputMode="decimal" defaultValue={request.paidAmount ?? ""} readOnly={salesPayments} required={payment !== "none"} placeholder="0" className={control} />
              </label>
              <label className={label}>
                Дата поступления
                <input name="paidAt" type="date" defaultValue={request.paidAt ?? ""} readOnly={salesPayments} required={payment !== "none"} className={control} />
              </label>
            </div>
            {salesPayments && salesAccess ? <a href={`/admin/otdel-prodazh/${request.id}#payments`} className="text-link text-sm">Управлять платежами в отделе продаж</a> : null}
          </Fieldset>

        </div>
        <div className="min-w-0 space-y-4">
          <Fieldset legend="Источник">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={label}>
                Канал
                <select name="channel" defaultValue={request.channel} className={control}>
                  {requestChannels.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className={label}>
                Уточнение источника
                <input name="sourceNote" maxLength={200} defaultValue={request.sourceNote ?? ""} placeholder="Например: рекомендация, выставка" className={control} />
              </label>
            </div>
            <p className="text-[0.8125rem] text-muted">Изменение источника и других полей сохраняется в истории заявки.</p>
          </Fieldset>

          <Fieldset legend="Заметки">
            <label htmlFor="notes" className="sr-only">
              Внутренние заметки
            </label>
            <textarea
              id="notes"
              name="notes"
              rows={4}
              maxLength={NOTES_MAX_LENGTH}
              defaultValue={request.notes}
              aria-label="Внутренние заметки"
              placeholder="Видны только в панели. Не записывайте лишние персональные данные."
              className={`${control} mt-0 resize-y`}
            />
          </Fieldset>

        </div>
      </div>
      <div className="space-y-2 border-t border-line bg-white pt-3 xl:sticky xl:bottom-0 xl:z-10 xl:pb-3">
        <ActionMessage state={state} />
        <button type="submit" disabled={pending} className={buttonClass("primary", "min-h-11 w-full px-5 sm:w-auto")}>
          {pending ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : null}
          {pending ? "Сохраняем…" : "Сохранить изменения"}
        </button>
      </div>
    </form>
  );
}
