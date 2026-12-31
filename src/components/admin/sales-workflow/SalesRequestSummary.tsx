import Link from "next/link";
import type { ReactNode } from "react";
import { formatMoney } from "@/lib/analytics/filters";
import type { requestCampaignSource } from "@/lib/marketing/campaign-repository";
import { describeAttribution, utmKeys } from "@/lib/requests/attribution";
import { formatMoscowDateTime } from "@/lib/requests/csv";
import { channelLabel, paymentLabel, stageLabel } from "@/lib/requests/funnel";
import type { RequestRecord } from "@/lib/requests/repository";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { SalesPanel } from "./Fields";

const date = new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeZone: "UTC" });

export function SalesRequestSummary({ request, campaign, lossReason }: {
  request: RequestRecord;
  campaign: Awaited<ReturnType<typeof requestCampaignSource>>;
  lossReason?: string;
}) {
  const source = request.attribution || request.channel === "site" ? describeAttribution(request.attribution) : null;
  const tags = utmKeys.flatMap(key => {
    const value = request.attribution?.[key];
    return value ? [`${key}=${value}`] : [];
  });
  const rows: { label: string; value: ReactNode }[] = [
    { label: "Телефон", value: request.phone || "—" },
    { label: "Почта", value: request.email || (request.emailUnavailable ? "У клиента нет почты" : "—") },
    { label: "Направление заявки", value: request.serviceTitle || "—" },
    { label: "Канал обращения", value: channelLabel(request.channel) },
    { label: "Этап заявки", value: stageLabel(request.stage) },
    { label: "Статус обработки", value: <StatusBadge status={request.status} /> },
    { label: "Ответственный по заявке", value: request.assignee || "—" },
    { label: "Сумма договора", value: request.dealAmount === null ? "—" : formatMoney(Number(request.dealAmount), request.currency) },
    { label: "Дата договора", value: request.contractDate ? date.format(new Date(request.contractDate)) : "—" },
    { label: "Оплата", value: paymentLabel(request.paymentStatus) },
    { label: "Получено", value: request.paidAmount === null ? "—" : formatMoney(Number(request.paidAmount), request.currency) },
    { label: "Дата оплаты", value: request.paidAt ? date.format(new Date(request.paidAt)) : "—" },
    ...(request.stage === "lost" ? [{ label: "Причина отказа", value: [lossReason, request.lossComment].filter(Boolean).join(" · ") || "—" }] : []),
  ];

  return <SalesPanel id="request" title="Данные заявки">
    <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
      <p className="text-muted">Обновлена {formatMoscowDateTime(request.updatedAt)} (МСК)</p>
      <Link href={`/admin/zayavki/${request.id}#request-work`} className="text-link">Редактировать в заявке</Link>
    </div>
    <dl className="grid gap-x-5 gap-y-3 text-sm sm:grid-cols-2 xl:grid-cols-3">
      {rows.map(({ label, value }) => <div key={label} className="min-w-0">
        <dt className="text-muted">{label}</dt><dd className="wrap-anywhere">{value}</dd>
      </div>)}
    </dl>
    {(source || request.sourceNote || tags.length > 0 || campaign?.title || campaign?.selected === "exclude") && (
      <dl className="grid gap-3 border-t border-line pt-3 text-sm sm:grid-cols-2">
        {(source || request.sourceNote) && <div className="min-w-0">
          <dt className="text-muted">Источник</dt>
          <dd className="wrap-anywhere">{[source, request.sourceNote].filter(Boolean).join(" · ")}</dd>
        </div>}
        {(campaign?.title || campaign?.selected === "exclude") && <div className="min-w-0">
          <dt className="text-muted">Рекламная кампания</dt>
          <dd className="wrap-anywhere">{campaign.campaign_id && campaign.title
            ? <Link className="text-link" href={`/admin/marketing?view=campaigns&campaign=${campaign.campaign_id}#campaign-${campaign.campaign_id}`}>{campaign.title}</Link>
            : "Источник не подтверждён"}</dd>
        </div>}
        {tags.length > 0 && <div className="min-w-0 sm:col-span-2">
          <dt className="text-muted">Метки ссылки</dt><dd className="wrap-anywhere">{tags.join(" · ")}</dd>
        </div>}
      </dl>
    )}
    <div className="grid gap-3 border-t border-line pt-3 text-sm sm:grid-cols-2">
      <div className="min-w-0"><h3 className="font-medium">Текст обращения</h3>
        <p className="mt-1 whitespace-pre-wrap wrap-anywhere">{request.message || "Описание не указано."}</p></div>
      <div className="min-w-0"><h3 className="font-medium">Внутренние заметки</h3>
        <p className="mt-1 whitespace-pre-wrap wrap-anywhere">{request.notes || "Заметок пока нет."}</p></div>
    </div>
  </SalesPanel>;
}
