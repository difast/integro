import { isRetiredService } from "@/config/legacy-service-urls";
import { confirmRequestReviewAction } from "../../actions";
import { reviewLabels } from "@/lib/requests/screening";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Mail, MessageSquare, Phone } from "lucide-react";
import { requireAdminPage } from "@/lib/admin/auth";
import { describeDbError } from "@/lib/db";
import { formatMoscowDateTime } from "@/lib/requests/csv";
import { RequestVisit } from "@/components/admin/RequestVisit";
import { channelLabel, paymentLabel, stageLabel } from "@/lib/requests/funnel";
import { listRequestHistory, type HistoryRecord } from "@/lib/requests/history";
import { requestNumberOf } from "@/lib/requests/number";
import { getRequest, listAssignees, listLossReasons, type LossReason, type RequestRecord } from "@/lib/requests/repository";
import { statusLabel } from "@/lib/requests/statuses";
import { DeleteRequest } from "@/components/admin/RequestEditor";
import { RequestWorkForm } from "@/components/admin/RequestWorkForm";
import { RequestCampaignForm } from "@/components/admin/marketing/CampaignForms";
import { listCampaigns, requestCampaignSource } from "@/lib/marketing/campaign-repository";
import { listDirections, type SalesDirection } from "@/lib/sales-plan/repository";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { getSalesDeal, listSalesPayments, salesPath, type Deal } from "@/lib/sales-workflow/repository";

export const metadata: Metadata = { title: "Заявка" };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

const fieldNames: Record<string, string> = {
  created: "Создана",
  status: "Статус",
  spam_review: "Проверка заявки",
  stage: "Этап",
  loss_reason: "Причина потери",
  assignee: "Ответственный",
  channel: "Канал",
  source_note: "Источник",
  deal_amount: "Сумма",
  currency: "Валюта",
  contract_date: "Дата договора",
  payment_status: "Оплата",
  paid_amount: "Получено",
  paid_at: "Дата оплаты",
  direction: "Направление плана продаж",
  service: "Направление заявки",
};
const actorNames: Record<string, string> = { admin: "сотрудник", system: "система", site: "сайт", bot: "бот" };

function historyValue(field: string, value: string | null, reasons: LossReason[], directions: SalesDirection[] = []): string {
  if (value === null || value === "") return "—";
  if (field === "spam_review" && value === "confirmed") return "Проверено менеджером";
  if (field === "status") return statusLabel(value);
  if (field === "stage") return stageLabel(value);
  if (field === "channel" || field === "created") return channelLabel(value);
  if (field === "payment_status") return paymentLabel(value);
  if (field === "loss_reason") return reasons.find((r) => String(r.id) === value)?.title ?? value;
  if ((field === "direction" || field === "service") && isRetiredService(value)) return "Архивное направление";
  if (field === "direction") return directions.find((d) => d.id === value)?.title ?? value;
  return value;
}

export default async function AdminRequestPage({ params, searchParams }: Props) {
  const owner = (await requireAdminPage()) === "primary";
  const { id } = await params;
  const created = (await searchParams).created === "1";

  let request: RequestRecord | null;
  let history: HistoryRecord[] = [];
  let reasons: LossReason[] = [];
  let assignees: string[] = [];
  let directions: SalesDirection[] = [];
  let salesDeal: Deal | null = null;
  let salesPayments: Awaited<ReturnType<typeof listSalesPayments>> = [];
  try {
    request = await getRequest(id);
    if (request)
      [history, reasons, assignees, directions, salesDeal, salesPayments] = await Promise.all([
        listRequestHistory(request.id),
        listLossReasons(true),
        listAssignees(),
        listDirections(),
        getSalesDeal(request.id),
        listSalesPayments(request.id),
      ]);
  } catch (error) {
    console.error("[admin] failed to load request:", describeDbError(error));
    return (
      <div className="container-page mt-10">
        <div role="alert" className="rounded-[var(--radius-card)] border-l-[3px] border-danger bg-white p-6">
          <h1 className="text-[1.25rem]">База данных недоступна</h1>
          <p className="mt-2 text-muted">Не удалось загрузить заявку. Обновите страницу позже.</p>
        </div>
      </div>
    );
  }
  if (!request) notFound();
  const advertising = owner ? await Promise.all([listCampaigns(),requestCampaignSource(request.id)]).catch(error => {
    console.error("[admin] request campaign source:", describeDbError(error));
    return null;
  }) : null;

  const hasVisit = request.channel === "site" || Boolean(request.attribution);
  const rows: { label: string; value: ReactNode }[] = [
    { label: "Поступила", value: `${formatMoscowDateTime(request.createdAt)} (МСК)` },
    { label: "Канал", value: channelLabel(request.channel) },
    { label: "Направление", value: request.serviceTitle },
    ...(hasVisit ? [] : [{ label: "Страница отправки", value: request.sourcePage ?? "—" }]),
    { label: "Контекст обращения", value: request.context ?? "—" },
    { label: "Редакция согласия", value: request.consentRevision },
    { label: "Изменена", value: `${formatMoscowDateTime(request.updatedAt)} (МСК)` },
  ];

  return (
    <div className="container-page mt-8 lg:mt-10">
      <Link href="/admin" className="inline-flex items-center gap-2 text-[0.9375rem] font-medium text-ink hover:text-bronze-deep">
        <ArrowLeft aria-hidden="true" className="h-4 w-4" />
        Все заявки
      </Link>

      <header className="crm-panel mt-4 grid items-start gap-4 p-4 sm:p-6 lg:grid-cols-2 lg:gap-6">
        <div className="min-w-0">
          <p className="text-sm text-muted">Заявка № {requestNumberOf(request.id)}</p>
          <h1 className="crm-page-title mt-1 wrap-anywhere">{request.name}</h1>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <StatusBadge status={request.status} />
            <span className="rounded-full border border-line px-2.5 py-1 text-xs font-medium text-muted">{stageLabel(request.stage)}</span>
            {owner && <Link href={salesPath + "/" + request.id} className="text-link text-sm">Отдел продаж</Link>}
          </div>
          {request.phone || request.email || request.emailUnavailable || request.chatClientId ? (
            <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line pt-3 text-sm">
              {request.phone ? (
                <a href={`tel:${request.phone.replace(/[^\d+]/g, "")}`} className="inline-flex min-h-8 items-center gap-2 text-link">
                  <Phone aria-hidden="true" className="h-4 w-4 shrink-0" />
                  {request.phone}
                </a>
              ) : null}
              {request.email ? (
                <a href={`mailto:${request.email}`} className="inline-flex min-h-8 min-w-0 items-center gap-2 text-link">
                  <Mail aria-hidden="true" className="h-4 w-4 shrink-0" />
                  <span className="min-w-0 wrap-anywhere">{request.email}</span>
                </a>
              ) : request.emailUnavailable ? <span className="text-muted">У клиента нет почты</span> : null}
              {request.chatClientId ? (
                <Link href={`/admin/obrashcheniya/${request.chatClientId}`} className="inline-flex min-h-8 items-center gap-2 text-link">
                  <MessageSquare aria-hidden="true" className="h-4 w-4 shrink-0" />
                  Открыть диалог
                </Link>
              ) : null}
            </div>
          ) : null}
        </div>
        <section aria-labelledby="request-message" className="min-w-0 border-t border-line pt-3 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6">
          <h2 id="request-message" className="crm-panel-heading">Текст обращения</h2>
          <p className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap wrap-anywhere text-ink">{request.message || "Описание не указано."}</p>
        </section>
      </header>
      {request.reviewReasons.length > 0 && <section className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-950" aria-labelledby="review-title">
        <h2 id="review-title" className="font-semibold">{request.reviewCompletedAt ? "Заявка проверена" : "Заявка на проверке"}</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{request.reviewReasons.map(reason => <li key={reason}>{reviewLabels[reason]}</li>)}</ul>
        {!request.reviewCompletedAt && <form className="mt-3" action={confirmRequestReviewAction.bind(null, request.id)}>
          <button type="submit" className="min-h-10 rounded-lg border border-amber-800 px-3 text-sm font-medium">Отметить проверенной</button>
        </form>}
      </section>}
      {created ? (
        <p role="status" className="mt-4 rounded-[var(--radius-control)] border-l-[3px] border-dark bg-white px-4 py-3 text-ink">
          Заявка создана.
        </p>
      ) : null}

      <section aria-labelledby="request-work" className="crm-panel mt-5 p-4 sm:p-6">
        <h2 id="request-work" className="crm-panel-heading">
          Работа с заявкой
        </h2>
        <div className="mt-4">
          <RequestWorkForm key={request.id} request={request} lossReasons={reasons.filter((r) => r.active || r.id === request.lossReasonId)}
            assignees={assignees} salesManaged={Boolean(salesDeal)} salesAssigned={Boolean(salesDeal?.responsible)}
            salesPayments={salesPayments.length > 0} salesAccess={owner} />
        </div>
      </section>

      <div className="mt-5 grid items-start gap-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-4">
          {hasVisit ? (
            <RequestVisit attribution={request.attribution} sourcePage={request.sourcePage} />
          ) : null}
          <section aria-labelledby="request-data" className="crm-panel p-4 sm:p-6">
            <h2 id="request-data" className="crm-panel-heading">Данные заявки</h2>
            <dl className="mt-3 divide-y divide-line border-t border-line">
              {rows.map((row) => (
                <div key={row.label} className="grid gap-1 py-2.5 sm:grid-cols-[minmax(8rem,1fr)_minmax(0,1.4fr)] sm:gap-3">
                  <dt className="text-sm text-muted">{row.label}</dt>
                  <dd className="min-w-0 text-sm wrap-anywhere text-ink">{row.value}</dd>
                </div>
              ))}
            </dl>
          </section>
        </div>

        <div className="min-w-0 space-y-4">
          {advertising && (advertising[0].length > 0 || advertising[1]?.selected === "exclude") && (
            <section aria-labelledby="request-ad-source" className="crm-panel p-4 sm:p-6">
              <h2 id="request-ad-source" className="crm-panel-heading">Рекламная кампания</h2>
              <p className="mt-2 text-sm text-muted">{advertising[1]?.campaign_id ?
                <Link className="text-bronze-deep underline" href={`/admin/marketing?view=campaigns&campaign=${advertising[1].campaign_id}#campaign-${advertising[1].campaign_id}`}>
                  {advertising[1].title}
                </Link> : "Кампания не определена"}
                {advertising[1]?.title ? advertising[1].selected === "auto" ? " · по UTM" : " · вручную" : ""}
              </p>
              <RequestCampaignForm key={request.id} request={request.id} campaigns={advertising[0].map(({id,title,platform}) => ({id,title,platform}))}
                selected={advertising[1]?.selected ?? "auto"} contact={advertising[1]?.contact_type ?? null} />
            </section>
          )}
          <details className="crm-panel p-4 sm:p-6">
            <summary className="crm-panel-heading cursor-pointer">История изменений</summary>
            {history.length === 0 ? (
              <p className="mt-3 text-[0.9375rem] text-muted">Изменений пока нет.</p>
            ) : (
              <ol className="mt-3 divide-y divide-line text-sm">
                {history.map((h) => (
                  <li key={h.id} className="wrap-anywhere py-2.5">
                    <span className="text-muted">{formatMoscowDateTime(h.changedAt)} · {actorNames[h.actor] ?? h.actor}:</span>{" "}
                    <span className="text-ink">
                      {h.field === "created"
                        ? `заявка создана (${historyValue("created", h.newValue, reasons)})`
                        : `${fieldNames[h.field] ?? h.field}: ${historyValue(h.field, h.oldValue, reasons, directions)} → ${historyValue(h.field, h.newValue, reasons, directions)}`}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </details>
          <section aria-labelledby="request-delete" className="crm-panel p-4 sm:p-6">
            <h2 id="request-delete" className="crm-panel-heading">
              Удаление
            </h2>
            <p className="mt-2 text-[0.875rem] text-muted">
              Удаляйте заявки, когда истёк срок их хранения или по требованию заявителя.
            </p>
            <div className="mt-4">
              <DeleteRequest id={request.id} />
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
