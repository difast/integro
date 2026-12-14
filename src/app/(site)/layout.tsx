import type { ReactNode } from "react";
import { SiteChrome } from "@/components/layout/SiteChrome";
import { YandexMetrika } from "@/components/layout/YandexMetrika";

export default function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <YandexMetrika />
      <SiteChrome>{children}</SiteChrome>
    </>
  );
}
