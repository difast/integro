"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useCookieNoticeAccepted } from "@/components/layout/CookieNotice";
import { WebChatLauncher } from "./WebChatLauncher";
import type { WebChatWidget } from "./WebChatWidget";

export function DeferredWebChat({ workingHours, policyHref }: { workingHours: string | null; policyHref: string }) {
  const cookieAccepted = useCookieNoticeAccepted();
  const [ready, setReady] = useState(false);
  const [openedEarly, setOpenedEarly] = useState(false);
  const [Widget, setWidget] = useState<typeof WebChatWidget | null>(null);
  const loading = useRef(false);

  const load = useCallback(() => {
    if (loading.current) return;
    loading.current = true;
    void import("./WebChatWidget")
      .then(({ WebChatWidget }) => setWidget(() => WebChatWidget))
      .catch(() => { loading.current = false; });
  }, []);

  useEffect(() => {
    const launcher = window.setTimeout(() => setReady(true), 600);
    // Сначала отрисовывается страница. Оставляем время для открытия приветствия на пятой секунде.
    const widget = window.setTimeout(load, Math.max(0, 3000 - performance.now()));
    return () => {
      window.clearTimeout(launcher);
      window.clearTimeout(widget);
    };
  }, [load]);

  const visible = ready && cookieAccepted;
  if (Widget) {
    return <Widget workingHours={workingHours} policyHref={policyHref} launcherVisible={visible} initiallyOpen={openedEarly} />;
  }

  return <WebChatLauncher visible={visible} onOpen={() => { setOpenedEarly(true); load(); }} />;
}
