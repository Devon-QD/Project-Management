/**
 * Release H: engines that read hours per day use each day's own hours when
 * the calendar holds working times. A half-day Friday counts 4 h; cost
 * loading and over-allocation follow from the timephased spread.
 */
import { describe, expect, it } from "vitest";

import { costLoad } from "@/lib/schedule/cost-loading";
import { applyEffortEdit, effortClock, regularDaysNeeded, seedEffortState } from "@/lib/schedule/effort";
import { resourceOverallocation } from "@/lib/schedule/overallocation";
import { assignmentHoursTest, spreadAssignment } from "@/lib/schedule/timephased";
import {
  hoursPerDayFromTimes,
  toTimedWorkCalendar,
  WORKING_TIMES_PRESETS,
  type TimeRange,
  type WeekTimes,
} from "@/lib/schedule/working-time";
import type { WorkCalendar } from "@/lib/working-days";

// March 2027: Mon 1 … Fri 5, Mon 8 … Fri 12.
const LUNCH: TimeRange[] = [
  { from: "08:00", to: "12:00" },
  { from: "13:00", to: "17:00" },
];
const HALF: TimeRange[] = [{ from: "08:00", to: "12:00" }];
const HALF_FRIDAY: WeekTimes = [[], LUNCH, LUNCH, LUNCH, LUNCH, HALF, []];
const FULL_WEEK: WeekTimes = [[], LUNCH, LUNCH, LUNCH, LUNCH, LUNCH, []];

const timed = (times: WeekTimes, exceptions: { date: string; name: string; working: boolean; times?: TimeRange[] }[] = []) =>
  toTimedWorkCalendar({ weekdays: [], exceptions, hours_per_day: hoursPerDayFromTimes(times), working_times: times });

const OFFICE = timed(HALF_FRIDAY);
const WEEK = { start: "2027-03-01", finish: "2027-03-05" };

const hoursOf = (s: ReturnType<typeof spreadAssignment>) => s.days.map((d) => d.hours);

describe("timephased work", () => {
  it("counts a half-day Friday as 4 h when the hours are empty", () => {
    const s = spreadAssignment({ units: 1, work_hours: null }, WEEK, { task: OFFICE, hoursPerDay: 8 });
    expect(hoursOf(s)).toEqual([8, 8, 8, 8, 4]);
    expect(s.work).toBe(36);
    expect(s.days.map((d) => d.units)).toEqual([1, 1, 1, 1, 1]);
    const crew = spreadAssignment({ units: 2, work_hours: null }, WEEK, { task: OFFICE, hoursPerDay: 8 });
    expect(hoursOf(crew)).toEqual([16, 16, 16, 16, 8]);
  });

  it("shares a flat assignment's hours by each day's hours", () => {
    const s = spreadAssignment({ units: 0.5, work_hours: 18 }, WEEK, { task: OFFICE, hoursPerDay: 8 });
    expect(hoursOf(s)).toEqual([4, 4, 4, 4, 2]);
    expect(s.days.every((d) => d.units === 0.5)).toBe(true);
  });

  it("loads a contoured or typed day against that day's own hours", () => {
    const typed = spreadAssignment(
      { units: 1, work_hours: 36, days: [{ date: "2027-03-05", hours: 4 }] },
      WEEK,
      { task: OFFICE, hoursPerDay: 8 }
    );
    expect(typed.days.at(-1)).toMatchObject({ date: "2027-03-05", hours: 4, units: 1, edited: true });
    expect(typed.days.slice(0, 4).map((d) => d.units)).toEqual([1, 1, 1, 1]);

    const bell = spreadAssignment({ units: 1, work_hours: 36, contour: "bell" }, WEEK, { task: OFFICE, hoursPerDay: 8 });
    expect(bell.work).toBeCloseTo(36, 9);
    // Each day's load is its hours ÷ its own hours (Friday has 4).
    for (const d of bell.days) {
      expect(d.units).toBeCloseTo(d.hours / (d.date === "2027-03-05" ? 4 : 8), 9);
    }
  });

  it("gives exactly the day-based answer when every day is a standard day", () => {
    const plain: WorkCalendar = { weekdays: [false, true, true, true, true, true, false], exceptions: [] };
    const full = timed(FULL_WEEK);
    const cases = [
      { units: 1, work_hours: null },
      { units: 1.5, work_hours: 47 },
      { units: 1, work_hours: 40, contour: "back_loaded" as const },
      { units: 1, work_hours: 40, contour: "bell" as const, days: [{ date: "2027-03-03", hours: 11 }] },
      { units: 1, work_hours: 50, overtime_hours: 6 },
    ];
    for (const a of cases) {
      const span = { start: "2027-03-01", finish: "2027-03-12" };
      expect(spreadAssignment(a, span, { task: full, hoursPerDay: 8 })).toEqual(
        spreadAssignment(a, span, { task: plain, hoursPerDay: 8 })
      );
    }
  });

  it("takes the shorter day when the resource's and the task's own calendars both apply", () => {
    const sixDay: WorkCalendar = { weekdays: [false, true, true, true, true, true, true], exceptions: [] };
    const hoursOn = assignmentHoursTest({ task: OFFICE, taskOwn: true, resource: sixDay, hoursPerDay: 8 })!;
    expect(["2027-03-04", "2027-03-05", "2027-03-06"].map(hoursOn)).toEqual([8, 4, 0]);
    // Project calendar (not the task's own): the resource's calendar decides.
    expect(assignmentHoursTest({ task: OFFICE, taskOwn: false, resource: sixDay, hoursPerDay: 8 })).toBeNull();
  });

  it("works the hours either side of midnight on a night shift", () => {
    const night = timed([
      [],
      [{ from: "22:00", to: "24:00" }],
      [{ from: "00:00", to: "06:00" }, { from: "22:00", to: "24:00" }],
      [{ from: "00:00", to: "06:00" }, { from: "22:00", to: "24:00" }],
      [{ from: "00:00", to: "06:00" }, { from: "22:00", to: "24:00" }],
      [{ from: "00:00", to: "06:00" }, { from: "22:00", to: "24:00" }],
      [{ from: "00:00", to: "06:00" }],
    ]);
    const s = spreadAssignment({ units: 1, work_hours: null }, { start: "2027-03-01", finish: "2027-03-06" }, { task: night, hoursPerDay: 8 });
    expect(hoursOf(s)).toEqual([2, 8, 8, 8, 8, 6]);
    expect(s.work).toBe(40);
  });

  it("uses an exception's own hours", () => {
    const cal = timed(FULL_WEEK, [{ date: "2027-03-03", name: "Half day", working: true, times: HALF }]);
    const s = spreadAssignment({ units: 1, work_hours: null }, WEEK, { task: cal, hoursPerDay: 8 });
    expect(hoursOf(s)).toEqual([8, 8, 4, 8, 8]);
  });
});

describe("cost loading and over-allocation follow", () => {
  it("costs the half-day Friday at 4 h", () => {
    const cost = costLoad({
      tasks: [{ id: "t", start_date: WEEK.start, end_date: WEEK.finish }],
      resources: [{ id: "crew", type: "work", standard_rate: 100 }],
      assignments: [{ task_id: "t", resource_id: "crew", units: 1, work_hours: null }],
      calendarFor: () => ({ calendar: OFFICE, hoursPerDay: 8 }),
    });
    expect(cost.total).toBe(3600);
    expect(cost.byDay.map((d) => d.cost)).toEqual([800, 800, 800, 800, 400]);
  });

  it("measures a Friday against its 4 hours", () => {
    const run = (fridayHours: number) =>
      resourceOverallocation({
        tasks: [{ id: "t", start_date: WEEK.start, end_date: WEEK.finish, project_id: "p" }],
        resources: [{ id: "crew", name: "Crew", type: "work", max_units: 1 }],
        assignments: [
          { task_id: "t", resource_id: "crew", units: 1, work_hours: 32 + fridayHours, days: [{ date: "2027-03-05", hours: fridayHours }] },
        ],
        calendars: { byId: () => null, projectDefault: () => OFFICE, hoursPerDay: () => 8 },
      });
    expect(run(4).over).toEqual([]);
    const over = run(6).over;
    expect(over.map((c) => [c.date, c.units])).toEqual([["2027-03-05", 1.5]]);
  });
});

describe("effort", () => {
  const seed = (type: string, durationDays: number, assignments: { resource_id: string; units: number; work_hours: number | null }[]) =>
    seedEffortState({
      type,
      durationDays,
      hoursPerDay: 8,
      assignments,
      clock: effortClock("2027-03-01", OFFICE),
    });

  it("has a clock only when the calendar holds working times", () => {
    expect(effortClock("2027-03-01", OFFICE)).not.toBeNull();
    expect(effortClock("2027-03-01", { weekdays: [false, true, true, true, true, true, false], exceptions: [] })).toBeNull();
    expect(effortClock(null, OFFICE)).toBeNull();
  });

  it("counts a Monday-to-Friday task at 100% as 36 h", () => {
    const s = seed("fixed_duration", 5, [{ resource_id: "crew", units: 1, work_hours: null }]);
    expect(s.workHours).toBe(36);
    // Four days (Mon–Thu) are 32 h; six days reach Monday: 44 h.
    expect(applyEffortEdit(s, { kind: "duration", durationDays: 4 }).workHours).toBe(32);
    expect(applyEffortEdit(s, { kind: "duration", durationDays: 6 }).workHours).toBe(44);
  });

  it("finds the days the hours need on the calendar's real days", () => {
    const s = seed("fixed_units", 5, [{ resource_id: "crew", units: 1, work_hours: 36 }]);
    expect(applyEffortEdit(s, { kind: "work", resourceId: "crew", workHours: 36 }).durationDays).toBe(5);
    expect(applyEffortEdit(s, { kind: "work", resourceId: "crew", workHours: 37 }).durationDays).toBe(6);
    // Two at 100% share 36 h: 18 h each = Mon, Tue and a quarter of Wed.
    const two = applyEffortEdit(applyEffortEdit(s, { kind: "effortDriven", on: true }), { kind: "add", resourceId: "mate", units: 1 });
    expect(two.durationDays).toBe(3);
    expect(two.assignments.map((a) => a.work_hours)).toEqual([18, 18]);
  });

  it("fits the crew to the duration's real hours (fixed work)", () => {
    const s = seed("fixed_work", 5, [{ resource_id: "crew", units: 1, work_hours: 36 }]);
    const four = applyEffortEdit(s, { kind: "duration", durationDays: 4 });
    expect(four.assignments[0]!.units).toBe(1.125); // 36 h in 32 h of days
    expect(four.workHours).toBe(36);
  });

  it("lets overtime shorten the task by real days", () => {
    const clock = effortClock("2027-03-01", OFFICE);
    // 40 h at 100%: Mon–Fri hold 36, so it needs Monday too (6 days); 4 h overtime fits Mon–Fri.
    expect(regularDaysNeeded([{ units: 1, work_hours: 40 }], 8, clock)).toBe(6);
    expect(regularDaysNeeded([{ units: 1, work_hours: 40, overtime_hours: 4 }], 8, clock)).toBe(5);
    expect(regularDaysNeeded([{ units: 1, work_hours: 40 }], 8)).toBe(5);
  });

  it("round the clock: one day of 24 h", () => {
    const allDay = timed(WORKING_TIMES_PRESETS.find((p) => p.key === "24_hours")!.times);
    const s = seedEffortState({
      type: "fixed_duration",
      durationDays: 2,
      hoursPerDay: 24,
      assignments: [{ resource_id: "crew", units: 1, work_hours: null }],
      clock: effortClock("2027-03-06", allDay),
    });
    expect(s.workHours).toBe(48);
  });
});
