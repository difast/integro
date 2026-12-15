"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { captureAttribution } from "@/lib/requests/attribution";

export function AttributionCapture() {
  const pathname = usePathname();
  useEffect(() => {
    captureAttribution();
  }, [pathname]);

  useEffect(() => {
    window.addEventListener("pageshow", captureAttribution);
    return () => window.removeEventListener("pageshow", captureAttribution);
  }, []);
  return null;
}
