/**
 * One spreader, every engine: for random tasks (any calendar, contour, work,
 * typed days, split or not) the hours the timephased engine spreads are the
 * work the effort maths holds, the hours cost loading prices, and the hours
 * over-allocation counts. No hours fall in a split task's pauses.
 */
import { describe, expect, it } from "vitest";

import { CONTOURS, type Contour } from "@/lib/schedule/contours";
import { costLoad } from "@/lib/schedule/cost-loading";
import { seedEffortState, workingDurationDays } from "@/lib/schedule/effort";
import {
  addPause,
  segmentDayTest,
  segmentGaps,
  type TaskSegment,
} from "@/lib/schedule/segments";
import { resourceOverallocation } from "@/lib/schedule/overallocation";
import {
  addDaysIso,
  spanDays,
  spreadAssignment,
  totalAfterEdits,
  type DayHours,
} from "@/lib/schedule/timephased";
import { isWorkingDay, type WorkCalendar } from "@/lib/working-days";

/** Small deterministic generator (mulberry32), so a failure can be replayed. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PROJECT: WorkCalendar = {
  weekdays: [false, true, true, true, true, true, false],
  exceptions: [{ date: "2026-03-30", working: false }],
};
const SIX_DAY: WorkCalendar = {
  weekdays: [false, true, true, true, true, true, true],
  exceptions: [],
};
const FOUR_DAY: WorkCalendar = {
  weekdays: [false, true, true, true, true, false, false],
  exceptions: [{ date: "2026-04-07", working: false }],
};
const CALS: Record<string, WorkCalendar> = { six: SIX_DAY, four: FOUR_DAY };
const HPD = 8;
const RATE = 10;

type Case = {
  id: string;
  start: string;
  finish: string;
  taskCal: string | null;
  resCal: string | null;
  units: number;
  work: number | null;
  contour: Contour;
  days: DayHours[] | null;
};

function makeCases(n: number, seed: number): Case[] {
  const r = rng(seed);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
  const out: Case[] = [];
  for (let i = 0; i < n; i++) {
    const start = addDaysIso("2026-03-01", Math.floor(r() * 90));
    const finish = addDaysIso(start, Math.floor(r() * 21));
    const taskCal = r() < 0.3 ? "six" : null;
    let resCal = r() < 0.3 ? "four" : null;
    const units = pick([0.25, 0.5, 1, 1.5, 2]);
    const contour = pick(CONTOURS);
    // Null work means units × duration on the task's days; that only matches
    // the assignment's days when the resource has no calendar of its own.
    let work: number | null = r() < 0.2 ? null : Math.round(r() * 20000) / 100;
    if (work == null) resCal = null;
    let days: DayHours[] | null = null;
    if (work != null && r() < 0.4) {
      const span = spanDays(start, finish);
      const edits = new Map<string, number>();
      const count = 1 + Math.floor(r() * 3);
      for (let k = 0; k < count; k++) edits.set(pick(span), Math.round(r() * 1200) / 100);
      const typed = [...edits].map(([date, hours]) => ({ date, hours }));
      // Saved the way the usage grid saves: work becomes the new total.
      const base = spreadAssignment(
        { units, work_hours: work, contour },
        { start, finish },
        { task: taskCal ? CALS[taskCal] : PROJECT, taskOwn: Boolean(taskCal), resource: resCal ? CALS[resCal] : null, hoursPerDay: HPD }
      );
      work = totalAfterEdits(base, edits);
      days = typed;
    }
    out.push({ id: `t${i}`, start, finish, taskCal, resCal, units, work, contour, days });
  }
  return out;
}

const CASES = makeCases(400, 20261205);

function engine(c: Case) {
  return spreadAssignment(
    { units: c.units, work_hours: c.work, contour: c.contour, days: c.days },
    { start: c.start, finish: c.finish },
    {
      task: c.taskCal ? CALS[c.taskCal] : PROJECT,
      taskOwn: Boolean(c.taskCal),
      resource: c.resCal ? CALS[c.resCal] : null,
      hoursPerDay: HPD,
    }
  );
}

describe("one spreader for every engine (random tasks)", () => {
  const spreads = new Map(CASES.map((c) => [c.id, engine(c)]));

  it("covers every contour, typed days and both calendar kinds", () => {
    expect(new Set(CASES.map((c) => c.contour)).size).toBe(CONTOURS.length);
    expect(CASES.some((c) => c.days?.length)).toBe(true);
    expect(CASES.some((c) => c.work == null)).toBe(true);
    expect(CASES.some((c) => c.resCal && c.taskCal)).toBe(true);
  });

  it("spreads exactly the work the effort maths holds", () => {
    for (const c of CASES) {
      const taskWorking = spanDays(c.start, c.finish).filter((d) =>
        isWorkingDay(d, c.taskCal ? CALS[c.taskCal] : PROJECT)
      ).length;
      const effort = seedEffortState({
        durationDays: Math.max(1, taskWorking),
        hoursPerDay: HPD,
        assignments: [{ resource_id: c.id, units: c.units, work_hours: c.work, contour: c.contour }],
      });
      const spread = spreads.get(c.id)!;
      const total = spread.days.reduce((s, d) => s + d.hours + d.overtime, 0);
      expect(total, c.id).toBeCloseTo(effort.assignments[0]!.work_hours, 6);
      expect(spread.work, c.id).toBeCloseTo(effort.assignments[0]!.work_hours, 6);
    }
  });

  it("cost loading prices the same hours", () => {
    const res = costLoad({
      tasks: CASES.map((c) => ({ id: c.id, start_date: c.start, end_date: c.finish })),
      resources: CASES.map((c) => ({ id: `r-${c.id}`, type: "work" as const, standard_rate: RATE, calendar_id: c.resCal })),
      assignments: CASES.map((c) => ({
        task_id: c.id,
        resource_id: `r-${c.id}`,
        units: c.units,
        work_hours: c.work,
        contour: c.contour,
        days: c.days,
      })),
      calendarFor: (t) => {
        const c = CASES.find((x) => x.id === t.id)!;
        return { calendar: c.taskCal ? CALS[c.taskCal]! : PROJECT, hoursPerDay: HPD, own: Boolean(c.taskCal) };
      },
      resourceCalendar: (r) => (r.calendar_id ? CALS[r.calendar_id]! : null),
    });
    for (const c of CASES) {
      const row = res.byAssignment.find((a) => a.task_id === c.id)!;
      const spread = spreads.get(c.id)!;
      expect(row.hours, c.id).toBeCloseTo(spread.work, 6);
      expect(row.cost, c.id).toBeCloseTo(spread.work * RATE, 4);
    }
  });

  it("over-allocation counts the same hours on the same days", () => {
    const res = resourceOverallocation({
      tasks: CASES.map((c) => ({ id: c.id, start_date: c.start, end_date: c.finish, calendar_id: c.taskCal, project_id: "p" })),
      resources: CASES.map((c) => ({ id: `r-${c.id}`, name: c.id, type: "work", max_units: 1, calendar_id: c.resCal })),
      assignments: CASES.map((c) => ({
        task_id: c.id,
        resource_id: `r-${c.id}`,
        units: c.units,
        work_hours: c.work,
        contour: c.contour,
        days: c.days,
      })),
      calendars: {
        byId: (id) => CALS[id] ?? null,
        projectDefault: () => PROJECT,
        hoursPerDay: () => HPD,
      },
    });
    const byResource = new Map<string, Map<string, number>>();
    for (const cell of res.cells) {
      const m = byResource.get(cell.resourceId) ?? new Map<string, number>();
      m.set(cell.date, (m.get(cell.date) ?? 0) + cell.hours);
      byResource.set(cell.resourceId, m);
    }
    for (const c of CASES) {
      const spread = spreads.get(c.id)!;
      const cells = byResource.get(`r-${c.id}`) ?? new Map<string, number>();
      for (const d of spread.days) {
        if (d.offCalendar || d.hours <= 1e-9) continue;
        expect(cells.get(d.date) ?? 0, `${c.id} ${d.date}`).toBeCloseTo(d.hours, 6);
      }
      const counted = [...cells.values()].reduce((s, h) => s + h, 0);
      const load = spread.days.filter((d) => !d.offCalendar).reduce((s, d) => s + d.hours, 0);
      expect(counted, c.id).toBeCloseTo(load, 6);
    }
  });
});

// ------------------------------------------------------------- split tasks

type SplitCase = Case & { segments: TaskSegment[] };

function makeSplitCases(n: number, seed: number): SplitCase[] {
  const r = rng(seed);
  const out: SplitCase[] = [];
  for (const c of makeCases(n * 3, seed)) {
    if (out.length >= n) break;
    const cal = c.taskCal ? CALS[c.taskCal]! : PROJECT;
    const works = segmentDayTest(cal);
    const span = spanDays(c.start, c.finish).filter(works);
    if (span.length < 3) continue;
    // One or two pauses at random working days after the first.
    let segs: TaskSegment[] = [];
    let task = { start: c.start, finish: c.finish };
    const pauses = 1 + Math.floor(r() * 2);
    for (let k = 0; k < pauses; k++) {
      const from = span[1 + Math.floor(r() * (span.length - 1))]!;
      const res = addPause(task, segs, { from, days: 1 + Math.floor(r() * 4), reason: "Rain" }, works);
      if ("error" in res || !res.segments.length) continue;
      segs = res.segments;
      task = { start: res.start, finish: res.finish };
    }
    if (segs.length < 2) continue;
    // Typed days from the unsplit case may now sit in a pause; keep them off this test.
    out.push({ ...c, id: `s${out.length}`, start: task.start, finish: task.finish, segments: segs, days: null, work: c.work == null ? null : c.work });
  }
  return out;
}

const SPLITS = makeSplitCases(200, 20261206);

function splitEngine(c: SplitCase) {
  return spreadAssignment(
    { units: c.units, work_hours: c.work, contour: c.contour, days: c.days },
    { start: c.start, finish: c.finish, segments: c.segments },
    {
      task: c.taskCal ? CALS[c.taskCal] : PROJECT,
      taskOwn: Boolean(c.taskCal),
      resource: c.resCal ? CALS[c.resCal] : null,
      hoursPerDay: HPD,
    }
  );
}

describe("split tasks: every engine skips the pauses (random tasks)", () => {
  const spreads = new Map(SPLITS.map((c) => [c.id, splitEngine(c)]));

  it("has enough split cases, with both pause counts", () => {
    expect(SPLITS.length).toBeGreaterThan(150);
    expect(SPLITS.some((c) => c.segments.length >= 3)).toBe(true);
  });

  it("puts no hours in a pause", () => {
    for (const c of SPLITS) {
      const gaps = segmentGaps(c.segments, segmentDayTest(c.taskCal ? CALS[c.taskCal] : PROJECT));
      for (const d of spreads.get(c.id)!.days) {
        const inGap = gaps.some((g) => d.date >= g.start && d.date <= g.finish);
        expect(inGap && d.hours > 1e-9, `${c.id} ${d.date}`).toBe(false);
      }
    }
  });

  it("spreads exactly the work the effort maths holds (duration = days in the pieces)", () => {
    for (const c of SPLITS) {
      const cal = c.taskCal ? CALS[c.taskCal]! : PROJECT;
      const effort = seedEffortState({
        durationDays: workingDurationDays(c.start, c.finish, cal, c.segments),
        hoursPerDay: HPD,
        assignments: [{ resource_id: c.id, units: c.units, work_hours: c.work, contour: c.contour }],
      });
      const spread = spreads.get(c.id)!;
      expect(spread.work, c.id).toBeCloseTo(effort.assignments[0]!.work_hours, 6);
    }
  });

  it("cost loading prices the same hours", () => {
    const res = costLoad({
      tasks: SPLITS.map((c) => ({ id: c.id, start_date: c.start, end_date: c.finish, segments: c.segments })),
      resources: SPLITS.map((c) => ({ id: `r-${c.id}`, type: "work" as const, standard_rate: RATE, calendar_id: c.resCal })),
      assignments: SPLITS.map((c) => ({
        task_id: c.id,
        resource_id: `r-${c.id}`,
        units: c.units,
        work_hours: c.work,
        contour: c.contour,
      })),
      calendarFor: (t) => {
        const c = SPLITS.find((x) => x.id === t.id)!;
        return { calendar: c.taskCal ? CALS[c.taskCal]! : PROJECT, hoursPerDay: HPD, own: Boolean(c.taskCal) };
      },
      resourceCalendar: (r) => (r.calendar_id ? CALS[r.calendar_id]! : null),
    });
    for (const c of SPLITS) {
      const row = res.byAssignment.find((a) => a.task_id === c.id)!;
      expect(row.hours, c.id).toBeCloseTo(spreads.get(c.id)!.work, 6);
      expect(row.cost, c.id).toBeCloseTo(spreads.get(c.id)!.work * RATE, 4);
    }
    // Nothing is spent in a pause.
    for (const day of res.byDay) {
      for (const c of SPLITS) {
        const gaps = segmentGaps(c.segments, segmentDayTest(c.taskCal ? CALS[c.taskCal] : PROJECT));
        if (!gaps.some((g) => day.date >= g.start && day.date <= g.finish)) continue;
        const hours = spreads.get(c.id)!.days.find((d) => d.date === day.date)?.hours ?? 0;
        expect(hours, `${c.id} ${day.date}`).toBe(0);
      }
    }
  });

  it("over-allocation counts the same hours on the same days", () => {
    const byId = new Map(SPLITS.map((c) => [c.id, c]));
    const res = resourceOverallocation({
      tasks: SPLITS.map((c) => ({ id: c.id, start_date: c.start, end_date: c.finish, calendar_id: c.taskCal, project_id: "p" })),
      resources: SPLITS.map((c) => ({ id: `r-${c.id}`, name: c.id, type: "work", max_units: 1, calendar_id: c.resCal })),
      assignments: SPLITS.map((c) => ({
        task_id: c.id,
        resource_id: `r-${c.id}`,
        units: c.units,
        work_hours: c.work,
        contour: c.contour,
      })),
      calendars: {
        byId: (id) => CALS[id] ?? null,
        projectDefault: () => PROJECT,
        hoursPerDay: () => HPD,
        segments: (t) => byId.get(t.id)?.segments ?? null,
      },
    });
    const byResource = new Map<string, Map<string, number>>();
    for (const cell of res.cells) {
      const m = byResource.get(cell.resourceId) ?? new Map<string, number>();
      m.set(cell.date, (m.get(cell.date) ?? 0) + cell.hours);
      byResource.set(cell.resourceId, m);
    }
    for (const c of SPLITS) {
      const spread = spreads.get(c.id)!;
      const cells = byResource.get(`r-${c.id}`) ?? new Map<string, number>();
      const counted = [...cells.values()].reduce((s, h) => s + h, 0);
      const load = spread.days.filter((d) => !d.offCalendar).reduce((s, d) => s + d.hours, 0);
      expect(counted, c.id).toBeCloseTo(load, 6);
      for (const d of spread.days) {
        if (d.offCalendar || d.hours <= 1e-9) continue;
        expect(cells.get(d.date) ?? 0, `${c.id} ${d.date}`).toBeCloseTo(d.hours, 6);
      }
    }
  });
});
