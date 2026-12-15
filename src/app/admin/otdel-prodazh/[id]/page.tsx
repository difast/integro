import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getAdminAccount } from "@/lib/admin/auth";
import { adminAccountEnabled } from "@/lib/admin/password";
import { getRequest, isUuid } from "@/lib/requests/repository";
import { paymentLabel, channelLabel } from "@/lib/requests/funnel";
import { formatMoscowDateTime } from "@/lib/requests/csv";
import { describeAttribution, utmKeys } from "@/lib/requests/attribution";
import { getSalesDocument } from "@/lib/sales-workflow/document";
import { getSalesDeal, listSalesPayments, salesPath } from "@/lib/sales-workflow/repository";
import { getDealExtras } from "@/lib/sales-workflow/overview";
import { accountNames, isClosedSale, salesFields, salesFromLegacy, salesLoss, salesStages, type SalesAccount } from "@/lib/sales-workflow/rules";
import { localTime } from "@/lib/sales-workflow/calendar";
import { ProposalEditor } from "@/components/admin/sales-workflow/ProposalEditor";
import { CopySalesText, SalesForm } from "@/components/admin/sales-workflow/Controls";
import { Field, SalesPanel, salesControl } from "@/components/admin/sales-workflow/Fields";
import { SalesDocumentUpload } from "@/components/admin/sales-workflow/SalesDocumentUpload";
import { contactAction, handoffAction, openDealAction, quoteTaskAction, recordPaymentAction, saveDealAction, saveProposalAction, sentProposalAction, taskAction } from "../actions";

const eventLabels: Record<string, string> = {
  opened: "Сделка открыта", stage: "Смена этапа", exception: "Исключение", details: "Карточка", reached: "Контакт",
  no_answer: "Недозвон", proposal: "КП", sent: "КП отправлено", handoff: "Передача", returned: "Возврат", accepted: "Принято",
  payment: "Платёж", task: "Задача", link: "Связь заявок", document: "Документ", loss_review: "Контроль потерь", contact_policy: "Правила контакта",
};
const qualificationFields: (keyof typeof salesFields)[] = ["region","object","needed","goal","timing","court","documents","access","decision","expert","objections"];
const officeFields: (keyof typeof salesFields)[] = ["approvals","contract","startTerms","handoff"];

export default async function SalesDealPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await getAdminAccount();
  if (!actor) redirect("/admin/vhod");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [request, deal] = await Promise.all([getRequest(id), getSalesDeal(id)]);
  if (!request) notFound();
  const header = (
    <>
      <Link href={salesPath} className="text-link text-sm">Отдел продаж</Link>
      <h1 className="crm-page-title wrap-anywhere">{request.name}</h1>
      <Link href={`/admin/zayavki/${id}`} className="text-link text-sm">Исходная заявка и финансы по сделке</Link>
    </>
  );
  if (!deal) return <div className="container-page space-y-4 py-8">
    {header}
    <SalesPanel title="Сделка в отделе продаж">
      <p className="text-sm text-muted">Текущий этап · {salesStages[salesFromLegacy[request.stage]]}.</p>
      <SalesForm action={openDealAction.bind(null,id)} label="Открыть карточку отдела продаж" />
    </SalesPanel>
  </div>;

  const [{ tasks, proposals, events, documents, candidates }, library, payments] = await Promise.all([getDealExtras(id), getSalesDocument(), listSalesPayments(id)]);
  const accounts = (Object.keys(accountNames) as SalesAccount[]).filter(key => adminAccountEnabled(key));
  const duplicate = deal.relation === "duplicate" && Boolean(deal.related_request);
  const closed = isClosedSale(deal.stage);
  const activeContact = !closed && !deal.no_contact && !duplicate;
  const activeTasks = tasks.filter(t => !t.completed_at && !t.cancelled_at).sort((a,b) => a.due_at.getTime() - b.due_at.getTime());
  const latest = proposals[0];
  const money = request.dealAmount === null ? "" : `${Number(request.dealAmount).toLocaleString("ru-RU")} ${request.currency}`;
  const fields = (keys: (keyof typeof salesFields)[]) => keys.map(key => (
    <Field key={key} label={salesFields[key][0]}>
      <textarea className={salesControl} rows={2} name={key} maxLength={salesFields[key][1]} defaultValue={deal.details[key]} />
    </Field>
  ));
  return <div className="container-page space-y-4 py-8">
    {header}
    <nav aria-label="Разделы сделки" className="flex flex-wrap gap-3 text-sm">
      {[["card","Данные и этап"],["tasks","Задачи"],["commercial","КП"],["transfer","Передача"],["documents","Документы"],["journal","Журнал"]].map(([target,label]) => (
        <a key={target} className="text-link" href={"#" + target}>{label}</a>
      ))}
    </nav>
    <SalesPanel id="card" title="Данные и этап">
      <dl className="grid gap-3 sm:grid-cols-2 text-sm">
        <div><dt className="text-muted">Контакты</dt><dd>{request.phone || "—"}{request.email ? " · " + request.email : ""}</dd></div>
        <div><dt className="text-muted">Услуга</dt><dd>{request.serviceTitle}</dd></div>
        <div><dt className="text-muted">Источник заявки</dt><dd>{channelLabel(request.channel)} · {describeAttribution(request.attribution)}
          {request.sourceNote ? " · " + request.sourceNote : ""}</dd></div>
        <div><dt className="text-muted">Сумма и оплата</dt><dd>{money || "—"} · {paymentLabel(request.paymentStatus)}</dd></div>
        {request.attribution ? <div><dt className="text-muted">Метки ссылки</dt><dd className="wrap-anywhere">
          {utmKeys.filter(key => request.attribution?.[key]).map(key => key + "=" + request.attribution?.[key]).join(" · ") || "—"}
        </dd></div> : null}
      </dl>
      <SalesForm key={deal.revision} action={saveDealAction.bind(null,id)} label="Сохранить сделку">
        <input type="hidden" name="revision" value={deal.revision} />
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <Field label="Этап продаж"><select name="stage" defaultValue={deal.stage} className={salesControl}>
            {Object.entries(salesStages).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
          </select></Field>
          <Field label="Ответственный"><select name="responsible" defaultValue={deal.responsible ?? ""} className={salesControl}>
            <option value="">Не назначен</option>{accounts.map(key => <option key={key} value={key}>{accountNames[key]}</option>)}
          </select></Field>
          <Field label="Координатор"><select name="coordinator" defaultValue={deal.coordinator ?? ""} className={salesControl}>
            <option value="">Не назначен</option>{accounts.map(key => <option key={key} value={key}>{accountNames[key]}</option>)}
          </select></Field>
          <Field label="Следующее действие"><input name="nextAction" maxLength={300} defaultValue={deal.next_action} className={salesControl} /></Field>
          <Field label="Следующий контакт или срок действия, МСК"><input type="datetime-local" name="nextAt" defaultValue={localTime(deal.next_at)} className={salesControl} /></Field>
          <Field label="Тип клиента"><select name="clientType" defaultValue={deal.details.clientType ?? ""} className={salesControl}>
            <option value="">Не указан</option><option value="person">Физическое лицо</option><option value="company">Юридическое лицо</option>
          </select></Field>
        </div>
        <details className="rounded-[var(--radius-card)] border border-line p-3">
          <summary className="cursor-pointer font-medium">Квалификация и исходные материалы</summary>
          <div className="mt-3 grid gap-3 md:grid-cols-2">{fields(qualificationFields)}</div>
        </details>
        <details className="rounded-[var(--radius-card)] border border-line p-3">
          <summary className="cursor-pointer font-medium">Источник и связанные обращения</summary>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            {fields(["source","utm","campaign","advert"])}
            <Field label="Связь с текущей заявкой"><select name="relation" defaultValue={deal.relation ?? ""} className={salesControl}>
              <option value="">Связи нет</option><option value="duplicate">Та же задача, дубль</option><option value="new_task">Новая задача существующего клиента</option>
            </select></Field>
            <Field label="ID связанной заявки"><input name="related" list="related-sales-requests" defaultValue={deal.related_request ?? ""} maxLength={36} className={salesControl} />
              <datalist id="related-sales-requests">{candidates.map(c => <option key={c.id} value={c.id}>{c.name} · {c.service_title}</option>)}</datalist>
            </Field>
          </div>
          {deal.related_request ? <Link href={salesPath+"/"+deal.related_request} className="mt-2 inline-block text-link text-sm">Открыть связанную сделку</Link> : null}
        </details>
        <details className="rounded-[var(--radius-card)] border border-line p-3">
          <summary className="cursor-pointer font-medium">Договор, оплата и данные для передачи</summary>
          <div className="mt-3 grid gap-3 md:grid-cols-2">{fields(officeFields)}</div>
          <Link href={`/admin/zayavki/${id}#request-work`} className="mt-2 inline-block text-link text-sm">Указать сумму, дату договора и оплату</Link>
        </details>
        <details className="rounded-[var(--radius-card)] border border-line p-3">
          <summary className="cursor-pointer font-medium">Отказ, прекращение касаний и исключения</summary>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            <Field label="Причина отказа"><select name="lossReason" className={salesControl}>
              <option value="">Выберите причину</option>{salesLoss.map(reason => <option key={reason}>{reason}</option>)}
            </select></Field>
            <Field label="Комментарий к отказу"><textarea name="lossComment" maxLength={500} defaultValue={request.lossComment ?? ""} className={salesControl} /></Field>
          </div>
          <label className="mt-3 flex gap-2 text-sm"><input type="checkbox" name="noContact" defaultChecked={deal.no_contact} />Клиент попросил прекратить касания</label>
          {actor === "primary" ? <>
            <label className="my-3 flex gap-2 text-sm"><input type="checkbox" name="managerLoss" defaultChecked={deal.manager_loss} />Подтверждена потеря по вине менеджера</label>
            <Field label="Обоснование исключения или повторного открытия"><textarea name="exception" maxLength={1000} className={salesControl} /></Field>
          </> : null}
        </details>
      </SalesForm>
    </SalesPanel>
    <SalesPanel id="tasks" title="Контакты и задачи">
      {activeContact ? <div className="grid gap-5 lg:grid-cols-2">
        <SalesForm action={contactAction.bind(null,id)} label="Зафиксировать попытку" secondary>
          <Field label="Результат контакта"><select name="outcome" className={salesControl}>
            <option value="reached">Контакт состоялся</option><option value="no_answer">Недозвон</option>
          </select></Field>
          <Field label="Итог разговора или попытки"><textarea name="note" required maxLength={1000} className={salesControl} /></Field>
        </SalesForm>
        <SalesForm action={quoteTaskAction.bind(null,id)} label="Поставить задачу на КП" secondary>
          <Field label="Исходные материалы получены"><select name="kind" className={salesControl}>
            <option value="standard">Стандартное КП</option><option value="complex">Сложное КП</option>
          </select></Field>
          <Field label="Согласованный срок, если отличается, МСК"><input name="nextAt" type="datetime-local" className={salesControl} /></Field>
        </SalesForm>
      </div> : <p className="text-sm text-muted">{deal.no_contact ? "Касания прекращены по просьбе клиента." : duplicate ? "Касания ведутся в исходной сделке." : "Сделка закрыта."}</p>}
      {activeTasks.length ? <ul className="divide-y divide-line">
        {activeTasks.map(task => <li key={task.key} className="space-y-2 py-3">
          <p className="text-sm font-medium">{task.label} · <span className={task.due_at < new Date() ? "text-danger" : "text-muted"}>{formatMoscowDateTime(task.due_at)}</span></p>
          {task.kind !== "first" && task.kind !== "handoff" ? <details><summary className="cursor-pointer text-sm text-link">Отметить выполненной</summary>
            <SalesForm action={taskAction.bind(null,id,task.key)} label="Записать результат" secondary>
              <Field label="Результат"><input name="note" maxLength={1000} required className={salesControl} /></Field>
            </SalesForm>
          </details> : null}
        </li>)}
      </ul> : <p className="text-sm text-muted">Активных задач нет.</p>}
    </SalesPanel>
    <SalesPanel id="commercial" title="Коммерческие предложения">
      {!closed && !duplicate ? <details className="rounded-[var(--radius-card)] border border-line p-3">
        <summary className="cursor-pointer font-medium">Заполнить шаблон и сохранить версию</summary>
        <div className="mt-3 space-y-4">
          <ProposalEditor templates={library.templates} action={saveProposalAction.bind(null,id)}
            previous={latest ? {template:latest.template,fields:latest.fields} : undefined}
            preset={{ имя: request.name, клиент: request.name, организация: request.name, услуга: request.serviceTitle,
              объект: deal.details.object ?? "", цель: deal.details.goal ?? "", сумма: request.currency === "RUB" && request.dealAmount
                ? Number(request.dealAmount).toLocaleString("ru-RU") : "" }} />
        </div>
      </details> : null}
      {proposals.map(version => <details key={version.version} className="rounded-[var(--radius-card)] border border-line p-3">
        <summary className="cursor-pointer text-sm font-medium">
          {version.template} · Версия {version.version} · {formatMoscowDateTime(version.created_at)} · {version.sent_at
            ? `Отправлено через ${version.sent_channel} ${formatMoscowDateTime(version.sent_at)}` : version.complete ? "Готово" : "Черновик"}
        </summary>
        <pre className="my-3 whitespace-pre-wrap wrap-anywhere font-sans text-sm">{version.body}</pre>
        <CopySalesText text={version.body} label="Скопировать версию" />
        {activeContact && version.complete && !version.sent_at && latest?.version === version.version ? <div className="mt-3 border-t border-line pt-3">
          <SalesForm action={sentProposalAction.bind(null,id,version.version)} label="Отметить отправленным" secondary>
            <Field label="Канал фактической отправки"><input name="channel" maxLength={80} required className={salesControl} /></Field>
            <Field label="Время фактической отправки, МСК"><input type="datetime-local" name="sentAt" className={salesControl} /></Field>
            <Field label="Согласованное следующее касание, МСК"><input type="datetime-local" name="nextAt" className={salesControl} /></Field>
            <label className="flex gap-2 text-sm"><input name="confirmed" type="checkbox" required />Я отправил клиенту эту версию КП</label>
          </SalesForm>
        </div> : null}
      </details>)}
      {!proposals.length ? <p className="text-sm text-muted">Версий пока нет.</p> : null}
    </SalesPanel>
    <SalesPanel id="payments" title="Платежи">
      {payments.length ? <ul className="divide-y divide-line text-sm">
        {payments.map(payment => <li key={payment.reference} className="py-2">
          {payment.day} · {payment.reference === "@legacy" ? "Ранее учтённая сумма" : payment.reference} · {payment.amount} {payment.currency}
        </li>)}
      </ul> : request.paidAmount && request.paymentStatus !== "none" ? <p className="text-sm text-muted">
        Ранее учтено {request.paidAmount} {request.currency}. При добавлении отдельного платежа эта сумма сохранится отдельной записью.
      </p> : <p className="text-sm text-muted">Поступлений пока нет.</p>}
      {!duplicate && deal.stage !== "lost" ? <SalesForm action={recordPaymentAction.bind(null,id)} label="Зафиксировать поступление" secondary>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Идентификатор платежа"><input name="reference" maxLength={100} required className={salesControl} /></Field>
          <Field label="Дата поступления"><input name="paidOn" type="date" required className={salesControl} /></Field>
          <Field label={`Сумма в ${request.currency}`}><input name="amount" inputMode="decimal" required className={salesControl} /></Field>
        </div>
        <label className="flex gap-2 text-sm"><input type="checkbox" name="verified" required />Платёж подтверждён по данным учёта</label>
      </SalesForm> : null}
    </SalesPanel>
    <SalesPanel id="transfer" title="Передача координатору">
      <Link href="/admin/koordinatsiya#section-2" className="text-link text-sm">Чек-лист приёма заказа</Link>
      <p className="text-sm">{deal.coordinator ? accountNames[deal.coordinator] : "Координатор ещё не назначен"}</p>
      {deal.handoff_return ? <p role="status" className="whitespace-pre-wrap text-sm text-danger">На уточнении · {deal.handoff_return}</p>
        : deal.accepted_at ? <p className="text-sm">Принято · {formatMoscowDateTime(deal.accepted_at)}</p>
          : deal.assigned_at ? <p className="text-sm">Ожидает подтверждения · {formatMoscowDateTime(deal.assigned_at)}</p> : null}
      {deal.details.handoff ? <p className="whitespace-pre-wrap text-sm">{deal.details.handoff}</p> : null}
      {deal.handoff_return && deal.stage === "won" ? <SalesForm action={handoffAction.bind(null,id)} label="Передать после уточнения" secondary>
        <input type="hidden" name="decision" value="again" />
      </SalesForm> : deal.coordinator === actor && deal.assigned_at && !deal.accepted_at ? <div className="grid gap-4 sm:grid-cols-2">
        <SalesForm action={handoffAction.bind(null,id)} label="Подтвердить приём">
          <input type="hidden" name="decision" value="accept" />
        </SalesForm>
        <SalesForm action={handoffAction.bind(null,id)} label="Вернуть на уточнение" secondary>
          <input type="hidden" name="decision" value="return" />
          <Field label="Что нужно уточнить"><input name="note" required maxLength={1000} className={salesControl} /></Field>
        </SalesForm>
      </div> : null}
    </SalesPanel>
    <SalesPanel id="documents" title="Внутренние документы">
      <p className="text-sm text-muted">PDF до 5 МБ. Документы доступны руководителю, ответственному и назначенному координатору. Клиенты передают материалы по утверждённому каналу.</p>
      {actor === "primary" || deal.responsible === actor || deal.coordinator === actor ? <>
        <SalesDocumentUpload requestId={id} />
        {documents.length ? <ul className="divide-y divide-line">
          {documents.map(doc => <li key={doc.id} className="py-2 text-sm">
            <a className="text-link wrap-anywhere" href={`/api/admin/sales-documents/${doc.id}`}>{doc.name}</a> · {Math.ceil(doc.size / 1024)} КБ
          </li>)}
        </ul> : null}
      </> : <p className="text-sm text-muted">У вашей учётной записи нет доступа к вложениям этой сделки.</p>}
    </SalesPanel>
    <SalesPanel id="journal" title="Журнал событий">
      <ol className="divide-y divide-line">{events.map(event => (
        <li key={event.id} className="py-2 text-sm">
          <div className="text-muted">{formatMoscowDateTime(event.created_at)} · {accountNames[event.actor as SalesAccount] ?? "Система"}</div>
          <p className="whitespace-pre-wrap wrap-anywhere">{eventLabels[event.kind] ?? event.kind} · {event.note.replace(/^(\w+) → (\w+)/, (label, a: string, b: string) =>
            Object.hasOwn(salesStages,a) && Object.hasOwn(salesStages,b) ? salesStages[a as keyof typeof salesStages] + " → " + salesStages[b as keyof typeof salesStages] : label)}</p>
        </li>
      ))}</ol>
    </SalesPanel>
  </div>;
}
