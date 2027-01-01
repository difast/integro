import type { CSSProperties } from "react";

export function HorizontalChartBar({ percent, order = 0, className, animateKey }: {
  percent: number;
  order?: number;
  className: string;
  animateKey?: string;
}) {
  return <div aria-hidden="true" className="relative h-2 overflow-hidden rounded bg-mist after:pointer-events-none after:absolute after:inset-0 after:bg-[repeating-linear-gradient(90deg,transparent_0_18%,white_18%_20%)]">
    <div key={animateKey} className={`crm-chart-fill-x h-full rounded ${className}`}
      style={{ "--chart-ratio": Math.min(100, Math.max(0, percent)) / 100, "--chart-delay": `${order * 55}ms` } as CSSProperties} />
  </div>;
}
