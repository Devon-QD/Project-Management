import { describe, expect, it } from "vitest";

import {
  computeCpm,
  cpmConstraintOffset,
  cpmDeadlineOffset,
  cpmDurationDays,
  cpmLinks,
} from "@/lib/schedule/cpm";
import { workingDurationDays } from "@/lib/schedule/effort";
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
    expect(c!.critical).toBe(true);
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
    expect([m!.es, m!.ef]).toEqual([5, 5]);
    expect(c!.es).toBe(5);
    expect(c!.critical).toBe(true);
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

describe("computeCpm deadlines", () => {
  const byId = (rs: ReturnType<typeof computeCpm>) => new Map(rs.map((r) => [r.id, r]));

  it("caps the late finish: float goes negative when the task finishes after its deadline", () => {
    const r = byId(
      computeCpm([
        { id: "a", duration_days: 5 },
        { id: "b", duration_days: 5, links: [{ id: "a" }], deadline: 8 },
      ])
    );
    // Two days late: b and the predecessor driving it both carry −2.
    expect(r.get("b")).toMatchObject({ es: 5, ef: 10, lf: 8, ls: 3, slack: -2, critical: true });
    expect(r.get("a")).toMatchObject({ es: 0, ef: 5, lf: 3, ls: -2, slack: -2, critical: true });
  });

  it("never moves the task (early dates are the same with or without it)", () => {
    const plan = [
      { id: "a", duration_days: 5 },
      { id: "b", duration_days: 3, links: [{ id: "a" }] },
      { id: "c", duration_days: 12 },
    ];
    const without = computeCpm(plan);
    const withDeadline = computeCpm(plan.map((t) => (t.id === "b" ? { ...t, deadline: 4 } : t)));
    expect(withDeadline.map((x) => [x.id, x.es, x.ef])).toEqual(without.map((x) => [x.id, x.es, x.ef]));
    expect(byId(withDeadline).get("b")!.slack).toBe(-4);
    expect(byId(without).get("b")!.slack).toBe(4);
  });

  it("a deadline after the planned finish only trims the float", () => {
    const r = byId(
      computeCpm([
        { id: "a", duration_days: 5, deadline: 7 },
        { id: "long", duration_days: 10 },
      ])
    );
    expect(r.get("a")).toMatchObject({ lf: 7, slack: 2, critical: false });
    // On its deadline exactly: zero float, critical.
    const on = byId(computeCpm([{ id: "a", duration_days: 5, deadline: 5 }, { id: "long", duration_days: 10 }]));
    expect(on.get("a")).toMatchObject({ slack: 0, critical: true });
  });

  it("works on a task with no successors (the project end no longer sets its late finish)", () => {
    const r = byId(
      computeCpm([
        { id: "a", duration_days: 3, deadline: 2 },
        { id: "b", duration_days: 10 },
      ])
    );
    expect(r.get("a")).toMatchObject({ es: 0, ef: 3, lf: 2, ls: -1, slack: -1, critical: true });
    // The other branch is untouched.
    expect(r.get("b")).toMatchObject({ slack: 0, critical: true });
  });

  it("milestone deadline: zero-length, so the deadline offset is its date", () => {
    const run = (deadline: number) =>
      byId(
        computeCpm([
          { id: "a", duration_days: 5 },
          { id: "m", duration_days: 1, milestone: true, links: [{ id: "a" }], deadline },
          { id: "tail", duration_days: 10 },
        ])
      ).get("m")!;
    expect(run(4)).toMatchObject({ es: 5, ef: 5, lf: 4, slack: -1, critical: true });
    expect(run(5)).toMatchObject({ slack: 0, critical: true });
    expect(run(8)).toMatchObject({ slack: 3, critical: false });
  });

  it("a deadline pulls an ALAP task in to finish on it, never before its predecessors", () => {
    const alap = { type: "ALAP" };
    const r = byId(
      computeCpm([
        { id: "a", duration_days: 3, constraint: alap, deadline: 5 },
        { id: "long", duration_days: 10 },
      ])
    );
    expect(r.get("a")).toMatchObject({ es: 2, ef: 5 });
    const blocked = byId(
      computeCpm([
        { id: "p", duration_days: 4 },
        { id: "a", duration_days: 3, links: [{ id: "p" }], constraint: alap, deadline: 5 },
        { id: "long", duration_days: 10 },
      ])
    );
    expect(blocked.get("a")).toMatchObject({ es: 4, ef: 7, slack: -2 });
  });

  it("ignores a missing or non-finite deadline", () => {
    const r = byId(
      computeCpm([
        { id: "a", duration_days: 5, deadline: null },
        { id: "b", duration_days: 5, deadline: Number.NaN },
        { id: "long", duration_days: 8 },
      ])
    );
    expect(r.get("a")!.slack).toBe(3);
    expect(r.get("b")!.slack).toBe(3);
  });

  it("deadline offsets line up with working-day finishes on a calendar", () => {
    // 2026-02-02 is a Monday; a two-week task ends Friday 13 Feb (ef = 10).
    const origin = "2026-02-02";
    const task = (deadline: string) => ({
      id: "t",
      duration_days: cpmDurationDays("2026-02-02", "2026-02-13", MON_FRI),
      deadline: cpmDeadlineOffset(origin, deadline, MON_FRI),
    });
    const at = (deadline: string) => computeCpm([task(deadline)])[0]!;
    expect(cpmDeadlineOffset(origin, "2026-02-13", MON_FRI)).toBe(10);
    expect(at("2026-02-13").slack).toBe(0);
    // Deadline Wednesday 11 Feb: finishes 2 working days after it.
    expect(at("2026-02-11").slack).toBe(-2);
    // A weekend deadline counts from the Friday before.
    expect(at("2026-02-15").slack).toBe(0);
    expect(cpmDeadlineOffset(origin, null, MON_FRI)).toBeNull();
    // Without a calendar: plain day deltas, like a "finish no later than".
    expect(cpmDeadlineOffset(origin, "2026-02-16", null)).toBe(14);
  });
});

describe("computeCpm with split tasks", () => {
  // A runs 1–2 Feb, pauses 3–5 Feb, and works 8–9 Feb 2027: 4 working days of
  // work over a 7-working-day span. B follows A finish-to-start.
  const cal = { weekdays: [false, true, true, true, true, true, false], exceptions: [] };
  const segs = [
    { start: "2027-02-01", finish: "2027-02-02" },
    { start: "2027-02-08", finish: "2027-02-09", reason: "Rain" },
  ];

  it("uses the span from first start to last finish, so links behave as in Project", () => {
    const span = cpmDurationDays("2027-02-01", "2027-02-09", cal);
    expect(span).toBe(7);
    // The work is only the days in the pieces.
    expect(workingDurationDays("2027-02-01", "2027-02-09", cal, segs)).toBe(4);
    const [a, b] = computeCpm([
      { id: "a", duration_days: span },
      { id: "b", duration_days: 3, links: [{ id: "a", type: "FS" }] },
    ]);
    expect(a).toMatchObject({ es: 0, ef: 7 });
    // B starts the working day after A's last piece (offset 7 = 10 Feb), not after 4 days of work.
    expect(b).toMatchObject({ es: 7, ef: 10, critical: true });
  });

  it("an SS successor starts with the first piece, an FF one finishes with the last", () => {
    const span = cpmDurationDays("2027-02-01", "2027-02-09", cal);
    const out = computeCpm([
      { id: "a", duration_days: span },
      { id: "ss", duration_days: 2, links: [{ id: "a", type: "SS" }] },
      { id: "ff", duration_days: 2, links: [{ id: "a", type: "FF" }] },
    ]);
    expect(out.find((r) => r.id === "ss")!.es).toBe(0);
    expect(out.find((r) => r.id === "ff")!.ef).toBe(7);
  });
});
