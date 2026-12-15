import type { NextConfig } from "next";
import { legacyServicePaths } from "./src/config/legacy-service-urls";

const nextConfig: NextConfig = {
  // Автономная сборка нужна только для Docker-образа (см. Dockerfile).
  // При обычном запуске через `npm start` переменная не задаётся.
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  poweredByHeader: false,
  outputFileTracingIncludes: {
    "/admin/otdel-prodazh": ["./docs/integro_sales_regulation.md"],
    "/admin/otdel-prodazh/*": ["./docs/integro_sales_regulation.md"],
    "/admin/koordinatsiya": ["./docs/integro_order_coordination.md"],
  },
  images: {
    formats: ["image/avif", "image/webp"],
  },
  // Устаревшие адреса ведут к действующим материалам и направлениям.
  async redirects() {
    return [
      { source: "/admin/plan-prodazh/nalogi", destination: "/admin/nalogi", permanent: true },
      ...Object.entries(legacyServicePaths).map(([source, destination]) => ({ source, destination, permanent: true })),
      { source: "/stati/dokumenty-dlya-ocenki-nedvizhimosti", destination: "/stati/chto-podgotovit-dlya-stroitelnoy-ekspertizy", permanent: true },
      { source: "/stati/kak-prohodit-rabota-s-ocenshchikom", destination: "/poryadok-raboty", permanent: true },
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
          ...(process.env.NODE_ENV === "production"
            ? [{ key: "Strict-Transport-Security", value: "max-age=31536000" }]
            : []),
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
      {
        source: "/api/admin/:path*",
        headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; frame-ancestors 'none'; sandbox" }],
      },
    ];
  },
};

export default nextConfig;
