import { describe, expect, it } from "vitest";

import { plannedTaskPct, planTone } from "@/lib/schedule/plan-tone";

const t = (over = {}) => ({
  start_date: "2026-12-01",
  end_date: "2026-12-10",
  baseline_start: null,
  baseline_due: null,
  ...over,
});

describe("planTone", () => {
  it("turns amber past 4 points behind and red past 15", () => {
    expect([planTone(26, 30), planTone(25, 30), planTone(15, 30), planTone(14, 30)]).toEqual([
      "on_plan",
      "slipping",
      "slipping",
      "late",
    ]);
    expect(planTone(80, 30)).toBe("on_plan");
    expect(planTone(0, null)).toBe("on_plan");
  });
});

describe("plannedTaskPct", () => {
  it("runs straight from start to finish, counting both days", () => {
    expect(plannedTaskPct(t(), "2026-11-30")).toBe(0);
    expect(plannedTaskPct(t(), "2026-12-01")).toBe(10);
    expect(plannedTaskPct(t(), "2026-12-05")).toBe(50);
    expect(plannedTaskPct(t(), "2026-12-10")).toBe(100);
    expect(plannedTaskPct(t(), "2027-01-10")).toBe(100);
  });

  it("follows the baseline when there is one, and needs a finish", () => {
    expect(
      plannedTaskPct(t({ baseline_start: "2026-11-01", baseline_due: "2026-11-10" }), "2026-12-01")
    ).toBe(100);
    expect(plannedTaskPct(t({ end_date: null }), "2026-12-05")).toBeNull();
  });
});
