import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Download, Mail, MessageSquare, Paperclip, Phone } from "lucide-react";
import { requireAdminPage } from "@/lib/admin/auth";
import { describeDbError } from "@/lib/db";
import { formatMoscowDateTime } from "@/lib/requests/csv";
import { describeAttribution } from "@/lib/requests/attribution";
import { channelLabel, paymentLabel, stageLabel } from "@/lib/requests/funnel";
import { listRequestHistory, type HistoryRecord } from "@/lib/requests/history";
import { requestNumberOf } from "@/lib/requests/number";
import { listRequestFiles, type RequestFileInfo } from "@/lib/requests/files";
import { formatFileSize } from "@/lib/request-files";
import { getRequest, listAssignees, listLossReasons, type LossReason, type RequestRecord } from "@/lib/requests/repository";
import { statusLabel } from "@/lib/requests/statuses";
import { DeleteRequest } from "@/components/admin/RequestEditor";
import { RequestWorkForm } from "@/components/admin/RequestWorkForm";
import { listDirections, type SalesDirection } from "@/lib/sales-plan/repository";
import { StatusBadge } from "@/components/admin/StatusBadge";

export const metadata: Metadata = { title: "Заявка" };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

const fieldNames: Record<string, string> = {
  created: "Создана",
  status: "Статус",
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
  direction: "Направление",
};
const actorNames: Record<string, string> = { admin: "сотрудник", system: "система", site: "сайт", bot: "бот" };

function historyValue(field: string, value: string | null, reasons: LossReason[], directions: SalesDirection[] = []): string {
  if (value === null || value === "") return "—";
  if (field === "status") return statusLabel(value);
  if (field === "stage") return stageLabel(value);
  if (field === "channel" || field === "created") return channelLabel(value);
  if (field === "payment_status") return paymentLabel(value);
  if (field === "loss_reason") return reasons.find((r) => String(r.id) === value)?.title ?? value;
  if (field === "direction") return directions.find((d) => d.id === value)?.title ?? value;
  return value;
}

export default async function AdminRequestPage({ params, searchParams }: Props) {
  await requireAdminPage();
  const { id } = await params;
  const created = (await searchParams).created === "1";

  let request: RequestRecord | null;
  let history: HistoryRecord[] = [];
  let reasons: LossReason[] = [];
  let assignees: string[] = [];
  let directions: SalesDirection[] = [];
  let files: RequestFileInfo[] = [];
  try {
    request = await getRequest(id);
    if (request)
      [history, reasons, assignees, directions, files] = await Promise.all([
        listRequestHistory(request.id),
        listLossReasons(true),
        listAssignees(),
        listDirections(),
        listRequestFiles(request.id),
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

  const rows: { label: string; value: ReactNode }[] = [
    { label: "Поступила", value: `${formatMoscowDateTime(request.createdAt)} (МСК)` },
    { label: "Канал", value: channelLabel(request.channel) },
    { label: "Источник посещения", value: describeAttribution(request.attribution) },
    ...(request.attribution?.landing ? [{ label: "Страница входа", value: request.attribution.landing }] : []),
    { label: "Направление", value: request.serviceTitle },
    { label: "Страница отправки", value: request.sourcePage ?? "—" },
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

      <header className="crm-panel mt-4 p-4 sm:p-6">
        <p className="text-sm text-muted">Заявка № {requestNumberOf(request.id)}</p>
        <h1 className="crm-page-title mt-1 wrap-anywhere">{request.name}</h1>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <StatusBadge status={request.status} />
          <span className="rounded-full border border-line px-2.5 py-1 text-xs font-medium text-muted">{stageLabel(request.stage)}</span>
        </div>
        {request.phone || request.email || request.chatClientId ? (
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
            ) : null}
            {request.chatClientId ? (
              <Link href={`/admin/obrashcheniya/${request.chatClientId}`} className="inline-flex min-h-8 items-center gap-2 text-link">
                <MessageSquare aria-hidden="true" className="h-4 w-4 shrink-0" />
                Открыть диалог
              </Link>
            ) : null}
          </div>
        ) : null}
      </header>
      {created ? (
        <p role="status" className="mt-4 rounded-[var(--radius-control)] border-l-[3px] border-dark bg-white px-4 py-3 text-ink">
          Заявка создана.
        </p>
      ) : null}

      <div className="mt-5 grid items-start gap-4 xl:grid-cols-12">
        <div className="min-w-0 space-y-4 xl:col-span-6">
          <section aria-labelledby="request-message" className="crm-panel p-4 sm:p-6">
            <h2 id="request-message" className="crm-panel-heading">Текст обращения</h2>
            <p className="mt-3 whitespace-pre-wrap wrap-anywhere text-ink">{request.message}</p>
          </section>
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
          {files.length > 0 ? (
            <section aria-labelledby="request-files" className="crm-panel p-4 sm:p-6">
              <h2 id="request-files" className="crm-panel-heading">
                Файлы клиента ({files.length})
              </h2>
              <ul className="mt-4 divide-y divide-line border-t border-line">
                {files.map((file) => (
                  <li key={file.id} className="flex items-center gap-3 py-3">
                    <Paperclip aria-hidden="true" className="h-4 w-4 shrink-0 text-muted" />
                    <span className="min-w-0 flex-1 break-all text-ink">{file.name}</span>
                    <span className="shrink-0 text-[0.875rem] text-muted">{formatFileSize(file.size)}</span>
                    {/* Обычная ссылка, а не Link: файл отдаётся как вложение, предзагрузка не нужна. */}
                    <a
                      href={`/api/admin/requests/${request.id}/files/${file.id}`}
                      download
                      className="inline-flex min-h-11 shrink-0 items-center gap-1.5 text-[0.9375rem] font-medium text-link"
                      aria-label={`Скачать ${file.name}`}
                    >
                      <Download aria-hidden="true" className="h-4 w-4" />
                      Скачать
                    </a>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-[0.8125rem] text-muted">
                Файлы прислал клиент: открывайте их с той же осторожностью, что и вложения в письмах.
              </p>
            </section>
          ) : null}
        </div>

        <div className="min-w-0 space-y-4 xl:col-span-6">
          <section aria-labelledby="request-work" className="crm-panel p-4 sm:p-6">
            <h2 id="request-work" className="crm-panel-heading">
              Работа с заявкой
            </h2>
            <div className="mt-4">
              <RequestWorkForm request={request} lossReasons={reasons.filter((r) => r.active || r.id === request.lossReasonId)} assignees={assignees} directions={directions} />
            </div>
          </section>
          <section aria-labelledby="request-history" className="crm-panel p-4 sm:p-6">
            <h2 id="request-history" className="crm-panel-heading">
              История изменений
            </h2>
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
          </section>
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
