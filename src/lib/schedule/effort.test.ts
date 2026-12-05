import { describe, expect, it } from "vitest";

import {
  applyEffortEdit,
  effortChanged,
  effortChangeReason,
  effortTypeFromMsp,
  effortTypeOf,
  effortTypeToMsp,
  finishFromDuration,
  overtimeDuration,
  overtimeToFit,
  pickTaskCalendar,
  quantityDurationDays,
  regularDaysNeeded,
  regularHours,
  seedEffortState,
  wholeWorkingDays,
  workHoursFor,
  workingDurationDays,
  type EffortState,
  type EffortType,
} from "@/lib/schedule/effort";

/** One crew at 100% for 10 working days of 8 hours = 80 h. */
function crewTask(type: EffortType, effortDriven = false, extra: Partial<EffortState> = {}) {
  return {
    ...seedEffortState({
      type,
      effortDriven,
      durationDays: 10,
      hoursPerDay: 8,
      assignments: [{ resource_id: "crew", units: 1 }],
    }),
    ...extra,
  };
}

const hoursOf = (s: EffortState, id: string) =>
  s.assignments.find((a) => a.resource_id === id)?.work_hours;
const unitsOf = (s: EffortState, id: string) =>
  s.assignments.find((a) => a.resource_id === id)?.units;

describe("work = duration × hours per day × units", () => {
  it("multiplies the three", () => {
    expect(workHoursFor(5, 8, 1.5)).toBe(60);
    expect(workHoursFor(5, 8, 0)).toBe(0);
  });

  it("rounds durations up to whole working days, ignoring float noise", () => {
    expect(wholeWorkingDays(12.5)).toBe(13);
    expect(wholeWorkingDays(10.0000000001)).toBe(10);
    expect(wholeWorkingDays(0)).toBe(1);
  });

  it("fills hours missing on older assignments and totals them", () => {
    const s = seedEffortState({
      durationDays: 10,
      hoursPerDay: 8,
      assignments: [
        { resource_id: "crew", units: 1 },
        { resource_id: "mason", units: 0.5, work_hours: 30 },
      ],
    });
    expect(s.type).toBe("fixed_duration");
    expect(hoursOf(s, "crew")).toBe(80);
    expect(hoursOf(s, "mason")).toBe(30);
    expect(s.workHours).toBe(110);
  });

  it("does not change the state it was given", () => {
    const s = crewTask("fixed_units");
    const copy = JSON.parse(JSON.stringify(s));
    applyEffortEdit(s, { kind: "units", resourceId: "crew", units: 2 });
    expect(s).toEqual(copy);
  });
});

describe("keep duration (fixed_duration)", () => {
  it("more crew means more hours, same duration", () => {
    const s = applyEffortEdit(crewTask("fixed_duration"), { kind: "units", resourceId: "crew", units: 2 });
    expect(s.durationDays).toBe(10);
    expect(hoursOf(s, "crew")).toBe(160);
    expect(s.workHours).toBe(160);
  });

  it("fewer hours means a smaller crew", () => {
    const s = applyEffortEdit(crewTask("fixed_duration"), { kind: "work", resourceId: "crew", workHours: 40 });
    expect(s.durationDays).toBe(10);
    expect(unitsOf(s, "crew")).toBe(0.5);
  });

  it("a shorter duration means fewer hours", () => {
    const s = applyEffortEdit(crewTask("fixed_duration"), { kind: "duration", durationDays: 5 });
    expect(unitsOf(s, "crew")).toBe(1);
    expect(s.workHours).toBe(40);
  });
});

describe("keep crew size (fixed_units)", () => {
  it("more crew finishes sooner with the same hours", () => {
    const s = applyEffortEdit(crewTask("fixed_units"), { kind: "units", resourceId: "crew", units: 2 });
    expect(s.durationDays).toBe(5);
    expect(s.workHours).toBe(80);
  });

  it("more hours take longer", () => {
    const s = applyEffortEdit(crewTask("fixed_units"), { kind: "work", resourceId: "crew", workHours: 160 });
    expect(s.durationDays).toBe(20);
    expect(unitsOf(s, "crew")).toBe(1);
  });

  it("a longer duration means more hours", () => {
    const s = applyEffortEdit(crewTask("fixed_units"), { kind: "duration", durationDays: 15 });
    expect(s.workHours).toBe(120);
    expect(unitsOf(s, "crew")).toBe(1);
  });

  it("hours typed on one row set the duration; the others follow at their %", () => {
    const start = applyEffortEdit(crewTask("fixed_units"), { kind: "add", resourceId: "labourer", units: 0.5 });
    const s = applyEffortEdit(start, { kind: "work", resourceId: "crew", workHours: 40 });
    expect(s.durationDays).toBe(5);
    expect(hoursOf(s, "crew")).toBe(40);
    expect(hoursOf(s, "labourer")).toBe(20);
    expect(s.workHours).toBe(60);
  });

  it("does not inflate the hours kept when the duration rounds up", () => {
    const s = applyEffortEdit(crewTask("fixed_units"), { kind: "work", resourceId: "crew", workHours: 100 });
    expect(s.durationDays).toBe(13);
    expect(s.workHours).toBe(100);
  });
});

describe("keep total hours (fixed_work)", () => {
  it("a longer duration means a smaller crew", () => {
    const s = applyEffortEdit(crewTask("fixed_work"), { kind: "duration", durationDays: 20 });
    expect(unitsOf(s, "crew")).toBe(0.5);
    expect(s.workHours).toBe(80);
  });

  it("more crew finishes sooner", () => {
    const s = applyEffortEdit(crewTask("fixed_work"), { kind: "units", resourceId: "crew", units: 2 });
    expect(s.durationDays).toBe(5);
    expect(s.workHours).toBe(80);
  });

  it("always shares hours with a new resource, even with effort-driven off", () => {
    const s = applyEffortEdit(crewTask("fixed_work", false), { kind: "add", resourceId: "crew-2" });
    expect(s.durationDays).toBe(5);
    expect(hoursOf(s, "crew")).toBe(40);
    expect(hoursOf(s, "crew-2")).toBe(40);
    expect(s.workHours).toBe(80);
  });

  it("a change to the total re-sets the duration", () => {
    const s = applyEffortEdit(crewTask("fixed_work"), { kind: "totalWork", workHours: 120 });
    expect(s.durationDays).toBe(15);
  });

  it("the first crew on a task with planned hours sets its duration", () => {
    const empty = seedEffortState({ type: "fixed_work", durationDays: 3, hoursPerDay: 8, workHours: 80, assignments: [] });
    const s = applyEffortEdit(empty, { kind: "add", resourceId: "crew", units: 2 });
    expect(s.durationDays).toBe(5);
    expect(s.workHours).toBe(80);
  });
});

describe("effort-driven", () => {
  it("on: a second crew shares the hours and halves the duration", () => {
    const s = applyEffortEdit(crewTask("fixed_units", true), { kind: "add", resourceId: "crew-2" });
    expect(s.durationDays).toBe(5);
    expect(hoursOf(s, "crew")).toBe(40);
    expect(hoursOf(s, "crew-2")).toBe(40);
    expect(s.workHours).toBe(80);
  });

  it("on: removing a crew gives its hours back to the rest", () => {
    const two = applyEffortEdit(crewTask("fixed_units", true), { kind: "add", resourceId: "crew-2" });
    const s = applyEffortEdit(two, { kind: "remove", resourceId: "crew-2" });
    expect(s.durationDays).toBe(10);
    expect(hoursOf(s, "crew")).toBe(80);
  });

  it("on, keeping duration: both crews go part-time", () => {
    const s = applyEffortEdit(crewTask("fixed_duration", true), { kind: "add", resourceId: "crew-2" });
    expect(s.durationDays).toBe(10);
    expect(unitsOf(s, "crew")).toBe(0.5);
    expect(unitsOf(s, "crew-2")).toBe(0.5);
    expect(s.workHours).toBe(80);
  });

  it("on: removing the last crew keeps the hours the job needs", () => {
    const s = applyEffortEdit(crewTask("fixed_units", true), { kind: "remove", resourceId: "crew" });
    expect(s.assignments).toEqual([]);
    expect(s.workHours).toBe(80);
  });

  it("off: a new crew brings its own hours and the duration stays", () => {
    const s = applyEffortEdit(crewTask("fixed_units", false), { kind: "add", resourceId: "crew-2" });
    expect(s.durationDays).toBe(10);
    expect(hoursOf(s, "crew-2")).toBe(80);
    expect(s.workHours).toBe(160);
  });

  it("off: removing a crew takes its hours away", () => {
    const two = applyEffortEdit(crewTask("fixed_units", false), { kind: "add", resourceId: "crew-2" });
    const s = applyEffortEdit(two, { kind: "remove", resourceId: "crew" });
    expect(s.durationDays).toBe(10);
    expect(s.workHours).toBe(80);
    const none = applyEffortEdit(s, { kind: "remove", resourceId: "crew-2" });
    expect(none.workHours).toBe(0);
  });

  it("ignores a resource that is already on the task", () => {
    const s = applyEffortEdit(crewTask("fixed_units", true), { kind: "add", resourceId: "crew" });
    expect(s.assignments).toHaveLength(1);
    expect(s.durationDays).toBe(10);
  });

  it("only switching type or effort-driven recomputes nothing", () => {
    const before = crewTask("fixed_units");
    const s = applyEffortEdit(before, { kind: "type", type: "fixed_work" });
    expect(s.type).toBe("fixed_work");
    expect(s.durationDays).toBe(10);
    expect(s.workHours).toBe(80);
    expect(effortChanged(before, s)).toBe(true);
    expect(effortChanged(before, crewTask("fixed_units"))).toBe(false);
  });
});

describe("production rate (quantity-driven duration)", () => {
  it("duration = quantity ÷ (rate × crew), rounded up", () => {
    expect(quantityDurationDays(200, 50)).toBe(4);
    expect(quantityDurationDays(200, 50, 1.5)).toBe(3);
    expect(quantityDurationDays(200, 50, 2)).toBe(2);
    // No crew yet counts as one full crew.
    expect(quantityDurationDays(200, 50, 0)).toBe(4);
    expect(quantityDurationDays(0, 50)).toBeNull();
    expect(quantityDurationDays(200, null)).toBeNull();
  });

  it("setting a rate re-sets the duration and the hours follow", () => {
    const s = applyEffortEdit(crewTask("fixed_duration"), { kind: "quantity", planned: 200, ratePerDay: 50 });
    expect(s.quantity).toEqual({ planned: 200, ratePerDay: 50 });
    expect(s.durationDays).toBe(4);
    expect(s.workHours).toBe(32);
  });

  it("a second crew halves the duration whatever the task type", () => {
    const rated = applyEffortEdit(crewTask("fixed_duration", false), { kind: "quantity", planned: 200, ratePerDay: 50 });
    const s = applyEffortEdit(rated, { kind: "add", resourceId: "crew-2" });
    expect(s.durationDays).toBe(2);
    expect(hoursOf(s, "crew")).toBe(16);
    expect(hoursOf(s, "crew-2")).toBe(16);
  });

  it("the duration cannot be typed while the quantity sets it", () => {
    const rated = applyEffortEdit(crewTask("fixed_units"), { kind: "quantity", planned: 200, ratePerDay: 50 });
    const s = applyEffortEdit(rated, { kind: "duration", durationDays: 9 });
    expect(s.durationDays).toBe(4);
  });

  it("clearing the rate stops it", () => {
    const rated = applyEffortEdit(crewTask("fixed_units"), { kind: "quantity", planned: 200, ratePerDay: 50 });
    const s = applyEffortEdit(rated, { kind: "quantity", planned: 200, ratePerDay: null });
    expect(s.quantity).toBeNull();
    expect(applyEffortEdit(s, { kind: "duration", durationDays: 9 }).durationDays).toBe(9);
  });
});

describe("calendar helpers", () => {
  // 2027-01-04 is a Monday.
  it("counts the start as day 1 and skips weekends", () => {
    expect(finishFromDuration("2027-01-04", 5)).toBe("2027-01-08");
    expect(finishFromDuration("2027-01-04", 6)).toBe("2027-01-11");
    expect(finishFromDuration("2027-01-09", 1)).toBe("2027-01-11");
  });

  it("follows a six-day calendar", () => {
    const sixDay = { weekdays: [false, true, true, true, true, true, true], exceptions: [] };
    expect(finishFromDuration("2027-01-04", 6, sixDay)).toBe("2027-01-09");
    expect(workingDurationDays("2027-01-04", "2027-01-09", sixDay)).toBe(6);
  });

  it("measures whole working days, both ends included", () => {
    expect(workingDurationDays("2027-01-04", "2027-01-08")).toBe(5);
    expect(workingDurationDays("2027-01-04", null)).toBe(1);
    expect(workingDurationDays(null, null)).toBe(1);
  });

  it("picks the task calendar, else the project one", () => {
    const cals = [
      { id: "a", is_project_calendar: false },
      { id: "p", is_project_calendar: true },
    ];
    expect(pickTaskCalendar(cals, "a")?.id).toBe("a");
    expect(pickTaskCalendar(cals, null)?.id).toBe("p");
    expect(pickTaskCalendar(cals, "gone")?.id).toBe("p");
    expect(pickTaskCalendar([], null)).toBeNull();
  });
});

describe("names and codes", () => {
  it("maps Microsoft Project task types both ways", () => {
    expect(effortTypeToMsp("fixed_units")).toBe(0);
    expect(effortTypeToMsp("fixed_duration")).toBe(1);
    expect(effortTypeToMsp("fixed_work")).toBe(2);
    expect(effortTypeToMsp(null)).toBe(1);
    expect(effortTypeFromMsp(2)).toBe("fixed_work");
    expect(effortTypeFromMsp(7)).toBeNull();
    expect(effortTypeFromMsp(null)).toBeNull();
    expect(effortTypeOf("certificate")).toBe("fixed_duration");
  });

  it("writes a plain reason for the date change", () => {
    const before = crewTask("fixed_units", true);
    const after = applyEffortEdit(before, { kind: "add", resourceId: "crew-2" });
    expect(effortChangeReason(before, after)).toBe(
      "Crew 1 → 2 (keep crew size): 10 working days → 5 working days"
    );
    const rated = applyEffortEdit(before, { kind: "quantity", planned: 200, ratePerDay: 50 });
    expect(effortChangeReason(before, rated)).toBe(
      "Resources changed (duration from quantity): 10 working days → 4 working days"
    );
  });
});

describe("overtime: regular hours decide the duration", () => {
  it("splits work into regular hours and overtime", () => {
    expect(regularHours({ work_hours: 80, overtime_hours: 16 })).toBe(64);
    expect(regularHours({ work_hours: 80 })).toBe(80);
    expect(regularHours({ work_hours: 10, overtime_hours: 30 })).toBe(0);
  });

  it("shortens the task by the days its regular hours no longer need, whatever the type", () => {
    for (const type of ["fixed_duration", "fixed_units", "fixed_work"] as const) {
      const s = applyEffortEdit(crewTask(type), { kind: "overtime", resourceId: "crew", overtimeHours: 16 });
      // 80 h, 16 of them overtime: 64 regular hours at 8 h a day = 8 days.
      expect(s.durationDays, type).toBe(8);
      expect(hoursOf(s, "crew"), type).toBe(80);
      expect(s.assignments[0]!.overtime_hours, type).toBe(16);
      expect(unitsOf(s, "crew"), type).toBe(1);
      expect(s.workHours, type).toBe(80);
    }
  });

  it("rounds up to whole working days and gives the days back when overtime goes", () => {
    const some = applyEffortEdit(crewTask("fixed_units"), { kind: "overtime", resourceId: "crew", overtimeHours: 10 });
    // 70 regular hours need 9 days (8.75 rounded up).
    expect(some.durationDays).toBe(9);
    const none = applyEffortEdit(some, { kind: "overtime", resourceId: "crew", overtimeHours: 0 });
    expect(none.durationDays).toBe(10);
    expect(none.assignments[0]!.overtime_hours).toBeUndefined();
    expect(effortChanged(crewTask("fixed_units"), none)).toBe(false);
  });

  it("is never more than the hours", () => {
    const s = applyEffortEdit(crewTask("fixed_units"), { kind: "overtime", resourceId: "crew", overtimeHours: 500 });
    expect(s.assignments[0]!.overtime_hours).toBe(80);
    expect(s.durationDays).toBe(1);
  });

  it("waits for the longest assignment: overtime on one of two full crews saves nothing", () => {
    const two = seedEffortState({
      type: "fixed_duration",
      durationDays: 10,
      hoursPerDay: 8,
      assignments: [
        { resource_id: "a", units: 1, work_hours: 80 },
        { resource_id: "b", units: 1, work_hours: 80 },
      ],
    });
    const one = applyEffortEdit(two, { kind: "overtime", resourceId: "a", overtimeHours: 16 });
    expect(one.durationDays).toBe(10);
    const both = applyEffortEdit(one, { kind: "overtime", resourceId: "b", overtimeHours: 16 });
    expect(both.durationDays).toBe(8);
  });

  it("keeps a crew's spare time: a half-busy crew still saves only what overtime frees", () => {
    // 10 days, but the crew's 40 h only need 5 at 100%: 8 h overtime frees one day.
    const loose = seedEffortState({
      type: "fixed_duration",
      durationDays: 10,
      hoursPerDay: 8,
      assignments: [{ resource_id: "crew", units: 1, work_hours: 40 }],
    });
    const s = applyEffortEdit(loose, { kind: "overtime", resourceId: "crew", overtimeHours: 8 });
    expect(s.durationDays).toBe(9);
  });

  it("works out the overtime a contoured assignment needs to fit fewer days", () => {
    const bell = { units: 1, work_hours: 80, contour: "bell" };
    const days = regularDaysNeeded([bell], 8);
    expect(days).toBeGreaterThan(10);
    const ot = overtimeToFit(bell, days - 2, 8);
    expect(ot).toBeGreaterThan(0);
    expect(regularDaysNeeded([{ ...bell, overtime_hours: ot }], 8)).toBe(days - 2);
    expect(overtimeToFit({ units: 1, work_hours: 40 }, 10, 8)).toBe(0);
  });

  it("keeps the overtime on top when the duration or units change", () => {
    const ot = applyEffortEdit(crewTask("fixed_duration"), { kind: "overtime", resourceId: "crew", overtimeHours: 16 });
    // Keep the units: 6 days × 8 h regular, plus the 16 h overtime.
    const shorter = applyEffortEdit(ot, { kind: "duration", durationDays: 6 });
    expect(hoursOf(shorter, "crew")).toBe(64);
    const half = applyEffortEdit(ot, { kind: "units", resourceId: "crew", units: 0.5 });
    expect(hoursOf(half, "crew")).toBe(8 * 4 + 16);
    // Fixed duration, more hours: regular hours set the units.
    const more = applyEffortEdit(ot, { kind: "work", resourceId: "crew", workHours: 96 });
    expect(more.durationDays).toBe(8);
    expect(unitsOf(more, "crew")).toBe(1.25);
    // Fixed units, more hours: regular hours set the duration.
    const units = applyEffortEdit(
      applyEffortEdit(crewTask("fixed_units"), { kind: "overtime", resourceId: "crew", overtimeHours: 16 }),
      { kind: "work", resourceId: "crew", workHours: 96 }
    );
    expect(units.durationDays).toBe(10);
  });

  it("shares hours by units and lets the regular hours set the duration (effort-driven)", () => {
    const ot = applyEffortEdit(crewTask("fixed_units", true), { kind: "overtime", resourceId: "crew", overtimeHours: 16 });
    const two = applyEffortEdit(ot, { kind: "add", resourceId: "crew-2" });
    // 80 h shared: 40 h each; the first keeps 16 h overtime, so 24 regular = 3 days; the second needs 5.
    expect(hoursOf(two, "crew")).toBe(40);
    expect(hoursOf(two, "crew-2")).toBe(40);
    expect(two.durationDays).toBe(5);
  });

  it("leaves a quantity-driven duration with the quantity", () => {
    const rated = applyEffortEdit(crewTask("fixed_units"), { kind: "quantity", planned: 200, ratePerDay: 50 });
    const s = applyEffortEdit(rated, { kind: "overtime", resourceId: "crew", overtimeHours: 8 });
    expect(s.durationDays).toBe(4);
    expect(hoursOf(s, "crew")).toBe(40);
  });

  it("says why the finish moved", () => {
    const before = crewTask("fixed_duration");
    const after = applyEffortEdit(before, { kind: "overtime", resourceId: "crew", overtimeHours: 16 });
    expect(effortChangeReason(before, after)).toBe(
      "Overtime 0 h → 16 h (regular hours decide the duration): 10 working days → 8 working days"
    );
  });

  it("moves the duration by the longest assignment's change in regular days", () => {
    const before = [{ units: 1, work_hours: 80 }];
    expect(overtimeDuration({ durationDays: 10, hoursPerDay: 8, before, after: [{ ...before[0]!, overtime_hours: 24 }] })).toBe(7);
    expect(overtimeDuration({ durationDays: 10, hoursPerDay: 8, before, after: before })).toBe(10);
    expect(overtimeDuration({ durationDays: 10, hoursPerDay: 8, before: [], after: [] })).toBe(10);
  });
});
