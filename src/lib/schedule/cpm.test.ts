import { describe, expect, it } from "vitest";

import {
  computeCpm,
  cpmConstraintOffset,
  cpmDurationDays,
  cpmLinks,
} from "@/lib/schedule/cpm";
import { addWorkingDays } from "@/lib/working-days";

describe("computeCpm", () => {
  it("marks critical path on a simple chain", () => {
    const result = computeCpm([
      { id: "a", duration_days: 5, depends_on: [] },
      { id: "b", duration_days: 3, depends_on: ["a"] },
      { id: "c", duration_days: 2, depends_on: ["b"] },
    ]);
    expect(result.every((r) => r.critical)).toBe(true);
    expect(result.find((r) => r.id === "c")?.ef).toBe(10);
  });

  it("gives slack to parallel branch", () => {
    const result = computeCpm([
      { id: "a", duration_days: 5, depends_on: [] },
      { id: "b", duration_days: 2, depends_on: ["a"] },
      { id: "c", duration_days: 10, depends_on: ["a"] },
      { id: "d", duration_days: 1, depends_on: ["b", "c"] },
    ]);
    const b = result.find((r) => r.id === "b")!;
    const c = result.find((r) => r.id === "c")!;
    expect(b.slack).toBeGreaterThan(0);
    expect(c.critical).toBe(true);
  });

  it("reports free float less than total slack when a successor is not on the driving path", () => {
    const result = computeCpm([
      { id: "a", duration_days: 2, depends_on: [] },
      { id: "b", duration_days: 2, depends_on: ["a"] },
      { id: "c", duration_days: 10, depends_on: ["a"] },
      { id: "d", duration_days: 1, depends_on: ["b"] },
    ]);
    const b = result.find((r) => r.id === "b")!;
    expect(b.freeFloat).toBe(0);
    expect(b.slack).toBeGreaterThan(b.freeFloat);
  });

  it("clamps SNET on early start", () => {
    const result = computeCpm([
      { id: "a", duration_days: 5, depends_on: [] },
      {
        id: "b",
        duration_days: 3,
        depends_on: ["a"],
        constraint: { type: "SNET", offset: 10 },
      },
    ]);
    expect(result.find((r) => r.id === "b")?.es).toBe(10);
  });

  it("uses task calendars for working-day duration so slack can change", () => {
    const weekdays = [false, true, true, true, true, true, false];
    const seven = [true, true, true, true, true, true, true];
    const start = "2026-02-02"; // Monday
    const end = "2026-02-08"; // Sunday — 7 calendar days, 5 Mon–Fri
    expect(cpmDurationDays(start, end, { weekdays, exceptions: [] })).toBe(5);
    expect(
      cpmDurationDays(start, end, { weekdays: seven, exceptions: [] })
    ).toBe(7);
    const result = computeCpm([
      {
        id: "a",
        duration_days: cpmDurationDays(start, end, {
          weekdays,
          exceptions: [],
        }),
      },
      {
        id: "b",
        duration_days: cpmDurationDays(start, end, {
          weekdays: seven,
          exceptions: [],
        }),
      },
      { id: "c", duration_days: 1, depends_on: ["a", "b"] },
    ]);
    expect(result.find((r) => r.id === "a")!.slack).toBeGreaterThan(0);
    expect(result.find((r) => r.id === "b")!.critical).toBe(true);
  });

  it("FIDIC helper stays on the TT working-day calendar, not a 7-day schedule calendar", () => {
    // Friday + 1 working day is still Monday — schedule calendars are CPM-only.
    expect(addWorkingDays("2026-01-09", 1)).toBe("2026-01-12");
  });

  it("cpmLinks accepts missing or non-array dependencies", () => {
    expect(cpmLinks(undefined)).toEqual([]);
    expect(cpmLinks(null)).toEqual([]);
    expect(cpmLinks({ depends_on_task_id: "a" } as never)).toEqual([]);
  });
});

const MON_FRI = {
  weekdays: [false, true, true, true, true, true, false],
  exceptions: [],
};

describe("computeCpm milestones", () => {
  it("gives a milestone no length, so it does not push its successor", () => {
    const [, m, c] = computeCpm([
      { id: "a", duration_days: 5 },
      { id: "m", duration_days: 1, milestone: true, links: [{ id: "a" }] },
      { id: "c", duration_days: 5, links: [{ id: "m" }] },
    ]);
    expect([m.es, m.ef]).toEqual([5, 5]);
    expect(c.es).toBe(5);
    expect(c.critical).toBe(true);
  });
});

describe("cpmConstraintOffset", () => {
  // 2026-02-02 is a Monday.
  it("keeps plain day deltas when there is no calendar", () => {
    expect(cpmConstraintOffset("2026-02-02", "SNET", "2026-02-16", null)).toBe(14);
    expect(cpmConstraintOffset("2026-02-02", "FNLT", "2026-02-16", null)).toBe(14);
  });

  it("counts working days with a calendar", () => {
    // Two working weeks before Monday 16 Feb.
    expect(cpmConstraintOffset("2026-02-02", "SNET", "2026-02-16", MON_FRI)).toBe(10);
    // A finish on Friday 13 Feb ends after its 10th working day.
    expect(cpmConstraintOffset("2026-02-02", "FNLT", "2026-02-13", MON_FRI)).toBe(10);
    expect(cpmConstraintOffset("2026-02-02", "ASAP", null, MON_FRI)).toBeNull();
  });
});
