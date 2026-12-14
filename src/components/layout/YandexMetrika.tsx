import { MetrikaPageViews } from "@/components/layout/MetrikaPageViews";

const counterId = 115072240;
const tagUrl = `https://mc.yandex.ru/metrika/tag.js?id=${counterId}`;
const counterScript = `
(function (m, e, t, r, i, k, a) {
  m[i] = m[i] || function () {
    (m[i].a = m[i].a || []).push(arguments);
  };
  m[i].l = 1 * new Date();
  for (var j = 0; j < document.scripts.length; j++) {
    if (document.scripts[j].src === r) return;
  }
  k = e.createElement(t);
  a = e.getElementsByTagName(t)[0];
  k.async = 1;
  k.src = r;
  a.parentNode.insertBefore(k, a);
})(window, document, 'script', '${tagUrl}', 'ym');

ym(${counterId}, 'init', {
  ssr: true,
  webvisor: true,
  clickmap: true,
  ecommerce: 'dataLayer',
  referrer: document.referrer,
  url: location.href,
  accurateTrackBounce: true,
  trackLinks: true
});
`;

export function YandexMetrika() {
  return (
    <>
      {/* Встроенный скрипт запускается при разборе HTML, до гидратации. */}
      <script id="yandex-metrika" dangerouslySetInnerHTML={{ __html: counterScript }} />
      <noscript>
        {/* eslint-disable-next-line @next/next/no-img-element -- Пиксель счётчика без JavaScript. */}
        <img src={`https://mc.yandex.ru/watch/${counterId}`} style={{ position: "absolute", left: -9999 }} alt="" />
      </noscript>
      <MetrikaPageViews counterId={counterId} />
    </>
  );
}
