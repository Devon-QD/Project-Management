import { describe, expect, it } from "vitest";

import { autoSchedule, type AutoTask } from "@/lib/schedule/auto-schedule";
import { computeCpm, computeCpmSweeps, cpmLinks, type CpmTask } from "@/lib/schedule/cpm";
import { stepLinks } from "@/lib/schedule/elapsed";
import { elapsedLagDays, formatLag, parseLag } from "@/lib/schedule/part-day";
import type { WorkCalendar } from "@/lib/working-days";

const MON_FRI: WorkCalendar = { weekdays: [false, true, true, true, true, true, false], exceptions: [] };
const ORIGIN = "2027-02-01"; // a Monday

const cpmTask = (id: string, duration: number, links: CpmTask["links"] = []): CpmTask => ({
  id,
  duration_days: duration,
  calendar: MON_FRI,
  links,
});

function both(tasks: CpmTask[]) {
  const fast = computeCpm(tasks, { origin: ORIGIN });
  const ref = computeCpmSweeps(tasks, { origin: ORIGIN });
  expect(fast).toEqual(ref);
  return new Map(fast.map((r) => [r.id, r]));
}

describe("elapsed lags: parse and show", () => {
  it("reads ed, eh, ew and leads, keeping the clock hours exactly", () => {
    expect(parseLag("3ed")).toEqual({ lag_days: 2, lag_unit: "ed", lag_hours: 72 });
    expect(parseLag("-12eh")).toEqual({ lag_days: 0, lag_unit: "eh", lag_hours: -12 });
    expect(parseLag("1ew")).toEqual({ lag_days: 5, lag_unit: "ed", lag_hours: 168 });
    expect(parseLag("2d")).toEqual({ lag_days: 2, lag_unit: null, lag_hours: null });
    expect(formatLag({ lag_days: 2, lag_unit: "ed", lag_hours: 72 })).toBe("+3ed");
    expect(formatLag({ lag_days: 0, lag_unit: "eh", lag_hours: -12 })).toBe("−12eh");
    expect(elapsedLagDays({ lag_unit: "eh", lag_hours: 36 })).toBe(1.5);
    expect(cpmLinks([{ depends_on_task_id: "p", type: "FS", lag_days: 2, lag_unit: "ed", lag_hours: 72 }])).toEqual([
      { id: "p", type: "FS", lag: 0, elapsed: 3 },
    ]);
  });

  it("splits each link type into two around the step", () => {
    expect(stepLinks("FS", false)).toEqual({ toStep: "FS", fromStep: "FS" });
    expect(stepLinks("SS", false)).toEqual({ toStep: "SS", fromStep: "FS" });
    expect(stepLinks("FF", false)).toEqual({ toStep: "FS", fromStep: "FF" });
    expect(stepLinks("SF", false)).toEqual({ toStep: "SS", fromStep: "FF" });
    expect(stepLinks("FS", true)).toEqual({ toStep: "FF", fromStep: "SS" });
    expect(stepLinks("SF", true)).toEqual({ toStep: "SF", fromStep: "SF" });
  });
});

describe("elapsed lags in the critical path", () => {
  it("counts a lag in calendar days over the weekend", () => {
    // Pour Mon 1 – Fri 5 Feb; cure +3ed runs Sat, Sun, Mon; strip starts Tue 9 (working day 6).
    const r = both([cpmTask("pour", 5), cpmTask("strip", 2, [{ id: "pour", type: "FS", elapsed: 3 }])]);
    expect([...r.keys()]).toEqual(["pour", "strip"]);
    expect(r.get("strip")).toMatchObject({ es: 6, ef: 8 });
    expect(r.get("pour")!.critical).toBe(true);
    expect(r.get("strip")!.critical).toBe(true);
  });

  it("starts from the predecessor's start for SS, and allows a lead", () => {
    const r = both([
      cpmTask("pour", 5),
      cpmTask("ss", 1, [{ id: "pour", type: "SS", elapsed: 3 }]),
      cpmTask("lead", 1, [{ id: "pour", type: "FS", elapsed: -2 }]),
    ]);
    // Mon 1 + 3 days = Thu 4 (working day 3).
    expect(r.get("ss")!.es).toBe(3);
    // Fri 5 finishes at midnight; 2 days before is the start of Thu 4.
    expect(r.get("lead")!.es).toBe(3);
  });

  it("is the same as a working-day lag when nothing is elapsed", () => {
    const r = both([cpmTask("a", 5), cpmTask("b", 2, [{ id: "a", type: "FS", lag: 1 }])]);
    expect(r.get("b")).toMatchObject({ es: 6, ef: 8 });
  });
});

describe("elapsed lags in automatic scheduling", () => {
  const auto = (id: string, start: string, finish: string, links: AutoTask["links"] = [], mode = "auto"): AutoTask => ({
    id,
    title: id,
    start,
    finish,
    schedule_mode: mode,
    calendar: MON_FRI,
    links,
  });

  it("places the successor after the elapsed days and says why", () => {
    const res = autoSchedule({
      tasks: [
        auto("Pour", "2027-02-01", "2027-02-05", [], "manual"),
        auto("Strip", "2027-02-01", "2027-02-02", [{ id: "Pour", type: "FS", elapsed: 3 }]),
      ],
      projectStart: ORIGIN,
    });
    expect(Object.keys(res.dates).sort()).toEqual(["Pour", "Strip"]);
    expect(res.dates.Strip).toEqual({ start: "2027-02-09", finish: "2027-02-10" });
    expect(res.moves.map((m) => m.taskId)).toEqual(["Strip"]);
    expect(res.moves[0]!.driver).toMatchObject({ kind: "link", taskId: "Pour", type: "FS", elapsedHours: 72 });
    expect(res.moves[0]!.reason).toContain("+3ed lag");
  });

  it("a lag that ends on a working day lets the successor start the next", () => {
    // Pour finishes Wed 3; +1ed runs Thu; Strip starts Fri 5.
    const res = autoSchedule({
      tasks: [
        auto("Pour", "2027-02-01", "2027-02-03", [], "manual"),
        auto("Strip", "2027-02-01", "2027-02-01", [{ id: "Pour", type: "FS", elapsed: 1 }]),
      ],
      projectStart: ORIGIN,
    });
    expect(res.dates.Strip).toEqual({ start: "2027-02-05", finish: "2027-02-05" });
  });
});
