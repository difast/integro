"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

type MetrikaWindow = Window & {
  ym?: (counterId: number, method: "hit", url: string, options: { referer: string }) => void;
};

/** Первый просмотр учитывает код счётчика, следующие — переходы через Next.js. */
export function MetrikaPageViews({ counterId }: { counterId: number }) {
  const pathname = usePathname();
  const previousUrl = useRef<string | null>(null);

  useEffect(() => {
    const url = window.location.href;
    const referer = previousUrl.current;
    previousUrl.current = url;

    if (referer && referer !== url) {
      (window as MetrikaWindow).ym?.(counterId, "hit", url, { referer });
    }
  }, [pathname, counterId]);

  return null;
}
