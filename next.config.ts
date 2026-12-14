import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Автономная сборка нужна только для Docker-образа (см. Dockerfile).
  // При обычном запуске через `npm start` переменная не задаётся.
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  poweredByHeader: false,
  experimental: {
    serverActions: {
      // Форма заявки принимает файлы: до 20 МБ вместе (src/lib/request-files.ts) плюс запас на разметку multipart.
      bodySizeLimit: "21mb",
    },
  },
  images: {
    formats: ["image/avif", "image/webp"],
  },
  // Устаревшие адреса ведут к действующим материалам и направлениям.
  async redirects() {
    return [
      { source: "/uslugi/ocenka", destination: "/uslugi", permanent: true },
      { source: "/uslugi/ocenka-kvartiry", destination: "/uslugi/sudebnaya-ekspertiza", permanent: true },
      { source: "/uslugi/ocenka-biznesa", destination: "/uslugi", permanent: true },
      { source: "/uslugi/ocenka-avtomobilya", destination: "/uslugi", permanent: true },
      { source: "/uslugi/ocenka-ushcherba-ot-zaliva", destination: "/uslugi/stroitelno-tehnicheskaya-ekspertiza", permanent: true },
      { source: "/stati/dokumenty-dlya-ocenki-nedvizhimosti", destination: "/stati/chto-podgotovit-dlya-stroitelnoy-ekspertizy", permanent: true },
      { source: "/stati/kak-prohodit-rabota-s-ocenshchikom", destination: "/poryadok-raboty", permanent: true },
      { source: "/stati/ocenka-imushchestva-dlya-suda", destination: "/uslugi/sudebnaya-ekspertiza", permanent: true },
      { source: "/stati/otchet-ob-ocenke-i-zaklyuchenie-eksperta", destination: "/stati/zaklyuchenie-eksperta-i-specialista", permanent: true },
      {
        source: "/politika-konfidencialnosti",
        destination: "/pravovaya-informaciya/politika-obrabotki-personalnyh-dannyh",
        permanent: true,
      },
      {
        source: "/soglasie-na-obrabotku",
        destination: "/pravovaya-informaciya/soglasie-na-obrabotku-personalnyh-dannyh",
        permanent: true,
      },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
      // Панель заявок и её API: не индексировать, не кешировать, не встраивать во фреймы.
      ...["/admin", "/admin/:path*", "/api/admin/:path*"].map((source) => ({
        source,
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
          { key: "Cache-Control", value: "no-store" },
          { key: "X-Frame-Options", value: "DENY" },
        ],
      })),
    ];
  },
};

export default nextConfig;
