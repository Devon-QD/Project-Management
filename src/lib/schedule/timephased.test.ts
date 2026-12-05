import { describe, expect, it } from "vitest";

import {
  CONTOURS,
  CONTOUR_SEGMENTS,
  contourAverage,
  contourDays,
  contourFromMsp,
  contourToMsp,
  contourWeights,
  MSP_CONTOURED,
} from "@/lib/schedule/contours";
import {
  assignmentDays,
  contourDuration,
  roundHours,
  spreadAssignment,
  spreadPeriodEdit,
  totalAfterEdits,
  typedDaysFromTimephased,
} from "@/lib/schedule/timephased";
import type { WorkCalendar } from "@/lib/working-days";

const MON_FRI: WorkCalendar = {
  weekdays: [false, true, true, true, true, true, false],
  exceptions: [],
};
const SIX_DAY: WorkCalendar = {
  weekdays: [false, true, true, true, true, true, true],
  exceptions: [],
};

// 2027-03-01 is a Monday; 01–12 March 2027 holds 10 working days.
const TEN_DAYS = { start: "2027-03-01", finish: "2027-03-12" };
const hours = (s: ReturnType<typeof spreadAssignment>) => s.days.map((d) => roundHours(d.hours));

describe("contours (Microsoft Project's table)", () => {
  it("has Project's eight contours with its averages", () => {
    expect(CONTOURS).toHaveLength(8);
    expect(contourAverage("flat")).toBe(1);
    expect(contourAverage("back_loaded")).toBeCloseTo(0.6);
    expect(contourAverage("front_loaded")).toBeCloseTo(0.6);
    expect(contourAverage("double_peak")).toBeCloseTo(0.5);
    expect(contourAverage("early_peak")).toBeCloseTo(0.5);
    expect(contourAverage("late_peak")).toBeCloseTo(0.5);
    expect(contourAverage("bell")).toBeCloseTo(0.5);
    expect(contourAverage("turtle")).toBeCloseTo(0.7);
  });

  it("over ten days, each day is one tenth of the table", () => {
    for (const c of CONTOURS) {
      expect(contourWeights(c, 10)).toEqual([...CONTOUR_SEGMENTS[c]]);
    }
  });

  it("keeps its average however many days it covers", () => {
    for (const c of CONTOURS) {
      for (const n of [1, 3, 7, 13, 25]) {
        const w = contourWeights(c, n);
        expect(w).toHaveLength(n);
        expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(n * 100 * contourAverage(c), 6);
        expect(Math.max(...w)).toBeLessThanOrEqual(100);
      }
    }
  });

  it("maps to and from Project's WorkContour numbers", () => {
    CONTOURS.forEach((c, i) => {
      expect(contourToMsp(c)).toBe(i);
      expect(contourFromMsp(i)).toBe(c);
    });
    expect(contourToMsp("bell", true)).toBe(MSP_CONTOURED);
    expect(contourFromMsp(MSP_CONTOURED)).toBeNull();
    expect(contourToMsp(null)).toBe(0);
  });
});

describe("spreadAssignment: each contour's shape", () => {
  it("flat: even hours, the assigned units every working day", () => {
    const s = spreadAssignment({ units: 1, work_hours: 80 }, TEN_DAYS, { task: MON_FRI });
    expect(s.flat).toBe(true);
    expect(hours(s)).toEqual(Array(10).fill(8));
    expect(s.days.every((d) => d.units === 1)).toBe(true);
    expect(s.days.map((d) => d.date)).not.toContain("2027-03-06");
  });

  it("each contour puts its table's share on each of ten days and keeps the total", () => {
    for (const c of CONTOURS) {
      const work = 10 * 8 * contourAverage(c);
      const s = spreadAssignment({ units: 1, work_hours: work, contour: c }, TEN_DAYS, { task: MON_FRI });
      expect(roundHours(s.hours)).toBe(roundHours(work));
      // Peak days are exactly the assigned units: 8 h at 100%.
      expect(hours(s)).toEqual(CONTOUR_SEGMENTS[c].map((p) => roundHours((p / 100) * 8)));
      expect(Math.max(...s.days.map((d) => d.units))).toBeCloseTo(1, 9);
    }
  });

  it("back loaded is light first and heavy last", () => {
    const s = spreadAssignment({ units: 1, work_hours: 48, contour: "back_loaded" }, TEN_DAYS, {
      task: MON_FRI,
    });
    expect(hours(s)).toEqual([0.8, 1.2, 2, 4, 4, 6, 6, 8, 8, 8]);
    expect(s.flat).toBe(false);
  });

  it("fixed duration keeps its dates: the hours are reshaped inside them", () => {
    const s = spreadAssignment({ units: 1, work_hours: 80, contour: "bell" }, TEN_DAYS, { task: MON_FRI });
    expect(s.days).toHaveLength(10);
    expect(roundHours(s.hours)).toBe(80);
    // Twice the average on the peak days: 200% load, which over-allocation shows.
    expect(Math.max(...s.days.map((d) => d.units))).toBeCloseTo(2, 9);
  });

  it("fills empty work as days × hours per day × units", () => {
    const s = spreadAssignment({ units: 0.5, work_hours: null }, TEN_DAYS, { task: MON_FRI, hoursPerDay: 10 });
    expect(s.hours).toBe(50);
    expect(hours(s)).toEqual(Array(10).fill(5));
  });

  it("works on days both the resource and the task's own calendar allow", () => {
    const sixDayRes = spreadAssignment({ units: 1, work_hours: 24 }, { start: "2027-03-05", finish: "2027-03-08" }, {
      task: MON_FRI,
      resource: SIX_DAY,
    });
    // Fri, Sat, Mon: the resource's own week wins over the project calendar.
    expect(sixDayRes.days.map((d) => d.date)).toEqual(["2027-03-05", "2027-03-06", "2027-03-08"]);
    const both = spreadAssignment({ units: 1, work_hours: 24 }, { start: "2027-03-05", finish: "2027-03-08" }, {
      task: MON_FRI,
      taskOwn: true,
      resource: SIX_DAY,
    });
    expect(both.days.map((d) => d.date)).toEqual(["2027-03-05", "2027-03-08"]);
  });

  it("a span with no working day carries the hours on its calendar days, as no load", () => {
    const s = spreadAssignment({ units: 1, work_hours: 16 }, { start: "2027-03-06", finish: "2027-03-07" }, {
      task: MON_FRI,
    });
    expect(s.days.map((d) => [d.date, d.hours, d.units, d.offCalendar])).toEqual([
      ["2027-03-06", 8, 0, true],
      ["2027-03-07", 8, 0, true],
    ]);
  });

  it("an undated task keeps its work on no day", () => {
    const s = spreadAssignment({ units: 1, work_hours: null }, { start: null, finish: null }, { hoursPerDay: 8 });
    expect(s.undated).toBe(true);
    expect(s.days).toEqual([]);
    expect(s.hours).toBe(8);
  });
});

describe("spreadAssignment: typed days", () => {
  const base = { units: 1, work_hours: 80 };

  it("a typed day has exactly its hours and the others do not move", () => {
    const before = spreadAssignment(base, TEN_DAYS, { task: MON_FRI });
    const edits = new Map([["2027-03-03", 4]]);
    const work = totalAfterEdits(before, edits);
    expect(work).toBe(76);
    const after = spreadAssignment(
      { ...base, work_hours: work, days: [{ date: "2027-03-03", hours: 4 }] },
      TEN_DAYS,
      { task: MON_FRI }
    );
    expect(hours(after)).toEqual([8, 8, 4, 8, 8, 8, 8, 8, 8, 8]);
    expect(after.flat).toBe(false);
    expect(after.days.find((d) => d.date === "2027-03-03")).toMatchObject({ edited: true, units: 0.5 });
  });

  it("keeps the other days of a contour when one day is typed", () => {
    const shaped = { units: 1, work_hours: 48, contour: "back_loaded" as const };
    const before = spreadAssignment(shaped, TEN_DAYS, { task: MON_FRI });
    const edits = new Map([["2027-03-12", 10]]);
    const after = spreadAssignment(
      { ...shaped, work_hours: totalAfterEdits(before, edits), days: [{ date: "2027-03-12", hours: 10 }] },
      TEN_DAYS,
      { task: MON_FRI }
    );
    expect(hours(after)).toEqual([0.8, 1.2, 2, 4, 4, 6, 6, 8, 8, 10]);
  });

  it("can put hours on a weekend inside the dates", () => {
    const s = spreadAssignment(
      { ...base, work_hours: 85, days: [{ date: "2027-03-06", hours: 5 }] },
      TEN_DAYS,
      { task: MON_FRI }
    );
    expect(s.days).toHaveLength(11);
    expect(s.days.find((d) => d.date === "2027-03-06")?.hours).toBe(5);
    expect(roundHours(s.hours)).toBe(85);
  });

  it("leaves out typed days outside the dates and says so", () => {
    const s = spreadAssignment({ ...base, days: [{ date: "2027-04-01", hours: 3 }] }, TEN_DAYS, { task: MON_FRI });
    expect(s.ignoredDays).toBe(1);
    expect(roundHours(s.hours)).toBe(80);
  });

  it("typing every day makes the total the typed hours", () => {
    const days = Array.from({ length: 5 }, (_, i) => ({ date: `2027-03-0${i + 1}`, hours: 6 }));
    const s = spreadAssignment({ units: 1, work_hours: 40, days }, { start: "2027-03-01", finish: "2027-03-05" }, {
      task: MON_FRI,
    });
    expect(s.hours).toBe(30);
  });
});

describe("spreadPeriodEdit: typing into a week or month cell", () => {
  const week = [
    { date: "2027-03-01", hours: 8, working: true },
    { date: "2027-03-02", hours: 8, working: true },
    { date: "2027-03-03", hours: 4, working: true },
    { date: "2027-03-04", hours: 0, working: true },
    { date: "2027-03-05", hours: 0, working: true },
    { date: "2027-03-06", hours: 0, working: false },
    { date: "2027-03-07", hours: 0, working: false },
  ];

  it("spreads in proportion to the hours already there", () => {
    const out = spreadPeriodEdit(week, 30);
    expect(out.get("2027-03-01")).toBe(12);
    expect(out.get("2027-03-02")).toBe(12);
    expect(out.get("2027-03-03")).toBe(6);
    expect(out.get("2027-03-04")).toBe(0);
    expect([...out.values()].reduce((a, b) => a + b, 0)).toBe(30);
  });

  it("spreads evenly over working days when the week is empty", () => {
    const empty = week.map((d) => ({ ...d, hours: 0 }));
    const out = spreadPeriodEdit(empty, 20);
    expect(["2027-03-01", "2027-03-02", "2027-03-03", "2027-03-04", "2027-03-05"].map((d) => out.get(d))).toEqual([
      4, 4, 4, 4, 4,
    ]);
    // The weekend held nothing and stays untyped.
    expect(out.has("2027-03-06")).toBe(false);
  });

  it("puts the rounding on the last day so the week adds up", () => {
    const empty = week.slice(0, 3).map((d) => ({ ...d, hours: 0 }));
    const out = spreadPeriodEdit(empty, 10);
    expect([...out.values()]).toEqual([3.33, 3.33, 3.34]);
  });

  it("a whole spread week cell, through the engine, changes work by the difference", () => {
    const before = spreadAssignment({ units: 1, work_hours: 80 }, TEN_DAYS, { task: MON_FRI });
    const firstWeek = before.days
      .filter((d) => d.date <= "2027-03-07")
      .map((d) => ({ date: d.date, hours: d.hours, working: true }));
    const edits = spreadPeriodEdit(firstWeek, 50);
    const work = totalAfterEdits(before, edits);
    expect(work).toBe(90);
    const after = spreadAssignment(
      { units: 1, work_hours: work, days: [...edits].map(([date, h]) => ({ date, hours: h })) },
      TEN_DAYS,
      { task: MON_FRI }
    );
    expect(hours(after)).toEqual([10, 10, 10, 10, 10, 8, 8, 8, 8, 8]);
  });
});

describe("splits and overtime (inputs for releases C and D)", () => {
  it("puts no hours in the gap of a split task", () => {
    const s = spreadAssignment(
      { units: 1, work_hours: 48 },
      {
        ...TEN_DAYS,
        segments: [
          { start: "2027-03-01", finish: "2027-03-03" },
          { start: "2027-03-10", finish: "2027-03-12" },
        ],
      },
      { task: MON_FRI }
    );
    expect(s.days.map((d) => d.date)).toEqual([
      "2027-03-01",
      "2027-03-02",
      "2027-03-03",
      "2027-03-10",
      "2027-03-11",
      "2027-03-12",
    ]);
    expect(hours(s)).toEqual(Array(6).fill(8));
    expect(s.flat).toBe(true);
  });

  it("a typed day in a split's gap is left out", () => {
    const s = spreadAssignment(
      { units: 1, work_hours: 16, days: [{ date: "2027-03-05", hours: 8 }] },
      { start: "2027-03-01", finish: "2027-03-12", segments: [{ start: "2027-03-01", finish: "2027-03-02" }] },
      { task: MON_FRI }
    );
    expect(s.ignoredDays).toBe(1);
    expect(s.days.map((d) => d.date)).toEqual(["2027-03-01", "2027-03-02"]);
  });

  it("planned overtime is part of the work, spread alongside, and does not load", () => {
    const s = spreadAssignment({ units: 1, work_hours: 50, overtime_hours: 10 }, { start: "2027-03-01", finish: "2027-03-05" }, {
      task: MON_FRI,
    });
    expect(s.hours).toBe(40);
    expect(s.overtime).toBe(10);
    expect(s.work).toBe(50);
    expect(s.days.map((d) => [d.hours, d.overtime, d.units])).toEqual(Array(5).fill([8, 2, 1]));
    expect(s.flat).toBe(false);
  });

  it("typed days carry their own overtime", () => {
    const s = spreadAssignment(
      { units: 1, work_hours: 44, overtime_hours: 4, days: [{ date: "2027-03-01", hours: 8, overtime_hours: 4 }] },
      { start: "2027-03-01", finish: "2027-03-05" },
      { task: MON_FRI }
    );
    expect(s.days[0]).toMatchObject({ hours: 8, overtime: 4, edited: true });
    expect(s.days.slice(1).every((d) => d.overtime === 0 && d.hours === 8)).toBe(true);
  });
});

describe("contour durations (fixed units and fixed work)", () => {
  it("flat is hours ÷ (hours per day × units)", () => {
    expect(contourDays(40, 1, 8, "flat")).toBe(5);
    expect(contourDays(41, 1, 8, "flat")).toBe(6);
    expect(contourDays(40, 2, 8, "flat")).toBe(3);
  });

  it("stretches by about 1 ÷ the average so no day goes above the units", () => {
    // Project's worked example: 40 h at 100% turtle ≈ 57 h of time, 7.14 days → 8 whole days.
    expect(contourDays(40, 1, 8, "turtle")).toBe(8);
    expect(contourDays(80, 1, 8, "bell")).toBe(20);
    expect(contourDays(48, 1, 8, "back_loaded")).toBe(10);
    for (const c of CONTOURS) {
      const n = contourDays(120, 1.5, 8, c)!;
      const s = spreadAssignment(
        { units: 1.5, work_hours: 120, contour: c },
        { start: "2027-03-01", finish: null, segments: null },
        { task: null }
      );
      expect(s).toBeTruthy();
      const w = contourWeights(c, n);
      const sum = w.reduce((a, b) => a + b, 0);
      expect((120 * Math.max(...w)) / sum).toBeLessThanOrEqual(12 + 1e-6);
    }
  });

  it("the longest assignment decides; fixed duration keeps its dates", () => {
    const assignments = [
      { units: 1, work_hours: 40, contour: "flat" },
      { units: 1, work_hours: 40, contour: "bell" },
    ];
    expect(contourDuration({ type: "fixed_units", assignments })).toBe(10);
    expect(contourDuration({ type: "fixed_work", assignments })).toBe(10);
    expect(contourDuration({ type: "fixed_duration", assignments })).toBeNull();
  });
});

describe("typedDaysFromTimephased (Project XML import)", () => {
  const working = assignmentDays(TEN_DAYS, (d) => {
    const day = new Date(`${d}T12:00:00Z`).getUTCDay();
    return day !== 0 && day !== 6;
  }).working;

  it("stores nothing when the file follows the contour", () => {
    const flat = working.map((date) => ({ date, hours: 6 }));
    expect(typedDaysFromTimephased(flat, { contour: "flat", working })).toEqual([]);
    const back = working.map((date, i) => ({ date, hours: (CONTOUR_SEGMENTS.back_loaded[i]! / 100) * 8 }));
    expect(typedDaysFromTimephased(back, { contour: "back_loaded", working })).toEqual([]);
  });

  it("treats Project's part-day flat pattern as flat", () => {
    const partDay = working.map((date, i) => ({ date, hours: i === 9 ? 4 : 8 }));
    expect(typedDaysFromTimephased(partDay, { contour: "flat", working })).toEqual([]);
  });

  it("keeps only the days that differ", () => {
    const edited = working.map((date, i) => ({ date, hours: i === 4 ? 2 : 8 }));
    expect(typedDaysFromTimephased(edited, { contour: "flat", working })).toEqual([
      { date: "2027-03-05", hours: 2 },
    ]);
  });

  it("re-reading the typed days gives back the same hours per day", () => {
    const perDay = working.map((date, i) => ({ date, hours: [8, 8, 2, 8, 8, 12, 8, 8, 0, 8][i]! }));
    const days = typedDaysFromTimephased(perDay, { contour: "flat", working });
    const work = perDay.reduce((n, d) => n + d.hours, 0);
    const s = spreadAssignment({ units: 1, work_hours: work, days }, TEN_DAYS, { task: MON_FRI });
    expect(hours(s)).toEqual(perDay.map((d) => d.hours));
  });
});
