import { formatDuration } from "@/lib/analytics/filters";
import { describeAttribution, utmKeys, type Attribution } from "@/lib/requests/attribution";

const time = new Intl.DateTimeFormat("ru-RU", {
  hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Europe/Moscow",
});

export function RequestVisit({ attribution, sourcePage }: { attribution: Attribution | null; sourcePage: string | null }) {
  const pages = attribution?.journey ?? [];
  const count = attribution?.pageViews ?? pages.length;
  const elapsed = pages[0] && attribution?.submittedAt ? (attribution.submittedAt - pages[0].at) / 1000 : null;
  const rows = [
    { label: "Источник посещения", value: describeAttribution(attribution) },
    ...(attribution?.referrer ? [{ label: "Домен перехода", value: attribution.referrer }] : []),
    { label: "Страница входа", value: attribution?.landing ?? "—" },
    { label: "Страница отправки", value: sourcePage ?? "—" },
  ];
  const tags = utmKeys.filter((key) => attribution?.[key]);
  return (
    <section aria-labelledby="request-visit" className="crm-panel min-w-0 p-4 sm:p-6">
      <h2 id="request-visit" className="crm-panel-heading">Переходы на сайте</h2>
      <dl className="mt-3 divide-y divide-line border-t border-line">
        {rows.map(({ label, value }) => (
          <div key={label} className="grid gap-1 py-2 sm:grid-cols-[minmax(8rem,1fr)_minmax(0,1.4fr)] sm:gap-3">
            <dt className="text-sm text-muted">{label}</dt>
            <dd className="min-w-0 text-sm wrap-anywhere text-ink">{value}</dd>
          </div>
        ))}
      </dl>
      {!attribution?.referrer && !attribution?.utm_source ? (
        <p className="mt-1 text-xs text-muted">Браузер не передал домен перехода, а метки источника отсутствуют.</p>
      ) : null}
      {tags.length ? (
        <details className="mt-3 border-t border-line pt-3 text-sm">
          <summary className="cursor-pointer font-medium text-ink">Метки ссылки</summary>
          <dl className="mt-2 space-y-1">
            {tags.map((key) => (
              <div key={key} className="grid grid-cols-[minmax(5rem,1fr)_minmax(0,2fr)] gap-2">
                <dt className="text-muted">{key}</dt>
                <dd className="wrap-anywhere text-ink">{attribution?.[key]}</dd>
              </div>
            ))}
          </dl>
        </details>
      ) : null}
      <h3 className="mt-4 border-t border-line pt-3 text-sm font-semibold text-ink">Маршрут в этой вкладке</h3>
      {pages.length ? (
        <>
          <p className="mt-1 text-xs text-muted">
            Просмотров · {count}{elapsed !== null ? ` · До отправки с первого записанного просмотра ${elapsed < 60 ? `${Math.floor(elapsed)} с` : formatDuration(elapsed)}` : ""}.
          </p>
          <ol aria-label="Страницы по порядку" className="mt-2 divide-y divide-line text-sm">
            {pages.map(({ path, at }, index) => (
              <li key={index} className="flex items-baseline justify-between gap-3 py-1.5">
                <span className="min-w-0 wrap-anywhere text-ink">{path}</span>
                <time className="shrink-0 text-xs text-muted tabular-nums">{time.format(at)}</time>
              </li>
            ))}
          </ol>
          <p className="mt-1 text-xs text-muted">{count > pages.length ? "Показаны первый и последние просмотры. " : ""}Время московское.</p>
        </>
      ) : (
        <p className="mt-1 text-sm text-muted">Для этой заявки маршрут не записан.</p>
      )}
    </section>
  );
}
