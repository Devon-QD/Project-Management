import { describe, expect, it } from "vitest";

import {
  applyEffortEdit,
  effortChanged,
  effortChangeReason,
  effortTypeFromMsp,
  effortTypeOf,
  effortTypeToMsp,
  finishFromDuration,
  pickTaskCalendar,
  quantityDurationDays,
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
