import { describe, expect, it } from "vitest";
import { analyticsWeek } from "@/lib/analytics/week";

describe("недельные периоды аналитики", () => {
  it("сравнивает текущую неделю с теми же днями прошлой недели по Москве", () => {
    const week = analyticsWeek(undefined, new Date("2025-06-11T21:30:00Z"));
    expect(week.range).toEqual({ from: "2025-06-09", to: "2025-06-12" });
    expect(week.previous).toEqual({ from: "2025-06-02", to: "2025-06-05" });
    expect(week.next).toBeNull();
  });

  it("показывает полную прошедшую неделю при выборе любой даты в ней", () => {
    const week = analyticsWeek("2025-01-01", new Date("2025-01-09T08:00:00Z"));
    expect(week.range).toEqual({ from: "2024-12-30", to: "2025-01-05" });
    expect(week.previous).toEqual({ from: "2024-12-23", to: "2024-12-29" });
    expect(week.next).toBe("2025-01-06");
  });
});
