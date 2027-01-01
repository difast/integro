import type { CSSProperties } from "react";

export function HorizontalChartBar({ percent, order = 0, className, animateKey }: {
  percent: number;
  order?: number;
  className: string;
  animateKey?: string;
}) {
  return <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-mist">
    <div key={animateKey} className={`crm-chart-fill-x h-full rounded-full ${className}`}
      style={{ "--chart-ratio": Math.min(100, Math.max(0, percent)) / 100, "--chart-delay": `${order * 55}ms` } as CSSProperties} />
  </div>;
}
