import { describe, expect, it } from "vitest";

import {
  barFractions,
  currentQuarterId,
  parseQuarterId,
  quarterFromIso,
  quarterSpan,
  quarterWindow,
  shiftQuarter,
} from "@/modules/roadmap/quarters";

describe("quarters", () => {
  it("parses and formats YYYY-Qn", () => {
    expect(parseQuarterId("2026-Q2")).toBe("2026-Q2");
    expect(parseQuarterId("bad")).toBeNull();
    expect(quarterFromIso("2026-05-15").id).toBe("2026-Q2");
    expect(quarterSpan(2026, 1)).toEqual({
      id: "2026-Q1",
      label: "Q1 2026",
      start: "2026-01-01",
      end: "2026-03-31",
      year: 2026,
      quarter: 1,
    });
  });

  it("navigates quarters across year boundaries", () => {
    expect(shiftQuarter("2026-Q1", -1).id).toBe("2025-Q4");
    expect(shiftQuarter("2026-Q4", 1).id).toBe("2027-Q1");
  });

  it("builds a window of consecutive quarters", () => {
    const win = quarterWindow("2026-Q1", 4);
    expect(win.map((q) => q.id)).toEqual([
      "2026-Q1",
      "2026-Q2",
      "2026-Q3",
      "2026-Q4",
    ]);
  });

  it("places bars from dates or target_quarter", () => {
    const win = quarterWindow("2026-Q1", 2);
    const fromDates = barFractions({
      start: "2026-02-01",
      end: "2026-05-15",
      target_quarter: null,
      window: win,
    });
    expect(fromDates).not.toBeNull();
    expect(fromDates!.left).toBeGreaterThan(0);
    expect(fromDates!.left + fromDates!.width).toBeLessThanOrEqual(1.001);

    const fromTarget = barFractions({
      start: null,
      end: null,
      target_quarter: "2026-Q1",
      window: win,
    });
    expect(fromTarget).not.toBeNull();
    expect(fromTarget!.left).toBeCloseTo(0, 2);
  });

  it("currentQuarterId returns a valid id", () => {
    expect(parseQuarterId(currentQuarterId())).not.toBeNull();
  });
});
