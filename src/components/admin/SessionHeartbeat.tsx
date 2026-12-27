"use client";

import { useEffect } from "react";

export function SessionHeartbeat() {
  useEffect(() => {
    let next = 0;
    const touch = () => {
      if (document.visibilityState !== "visible" || Date.now() < next) return;
      next = Date.now() + 15 * 60_000;
      void fetch("/api/admin/session", { method:"POST", credentials:"same-origin" }).catch(() => {});
    };
    touch();
    const timer = window.setInterval(touch, 15 * 60_000);
    document.addEventListener("visibilitychange", touch);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", touch);
    };
  }, []);
  return null;
}
