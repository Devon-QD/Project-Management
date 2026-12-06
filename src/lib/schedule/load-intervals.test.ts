/**
 * Interval resource load must give exactly what the day engine gives:
 * the same over-allocated days (units, hours, overtime, caps), weekly
 * loads, peaks, task lists and order, and the same day cells in a range.
 */
import { describe, expect, it } from "vitest";

import { fixtureOverallocInput } from "@/lib/perf/engines";
import { makeFixture } from "@/lib/perf/fixtures";
import { fromDayEngine, intervalOverallocation, loadState, updateLoad, type LoadInput } from "@/lib/schedule/load-intervals";
import {
  resourceOverallocation,
  resourcePeaks,
  weeklyLoad,
  type OverallocAssignment,
  type OverallocResource,
  type OverallocTask,
} from "@/lib/schedule/overallocation";
import type { TimedWorkCalendar } from "@/lib/schedule/working-time";
import type { WorkCalendar } from "@/lib/working-days";

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 0x100000000;
  };
}

const DAY = 86_400_000;
const isoAt = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const BASE = Date.UTC(2026, 0, 5);

const TIMED: TimedWorkCalendar = {
  weekdays: [false, true, true, true, true, true, false],
  exceptions: [{ date: "2026-03-06", working: true, times: [{ from: "08:00", to: "12:00" }] }],
  times: [
    [],
    [{ from: "08:00", to: "12:00" }, { from: "13:00", to: "17:00" }],
    [{ from: "08:00", to: "12:00" }, { from: "13:00", to: "17:00" }],
    [{ from: "08:00", to: "12:00" }, { from: "13:00", to: "17:00" }],
    [{ from: "08:00", to: "12:00" }, { from: "13:00", to: "17:00" }],
    [{ from: "08:00", to: "12:00" }],
    [],
  ],
  hoursPerDay: 8,
};

const PART_TIMES = ["09:30", "10:00", "12:00", "13:00", "15:45"];

/** A random project with every kind of assignment the day engine handles. */
function randomInput(rnd: () => number): LoadInput {
  const cals: Record<string, WorkCalendar> = {
    six: { weekdays: [false, true, true, true, true, true, true], exceptions: [{ date: isoAt(BASE + 10 * DAY), working: false }] },
    four: { weekdays: [false, true, true, true, true, false, false], exceptions: [] },
    timed: TIMED,
  };
  const calIds = [null, null, null, "six", "four", "timed"];
  const tasks: OverallocTask[] = [];
  const nTasks = 5 + Math.floor(rnd() * 25);
  for (let i = 0; i < nTasks; i++) {
    const start = BASE + Math.floor(rnd() * 120) * DAY;
    const len = Math.floor(rnd() * 25) - 2;
    const t: OverallocTask = {
      id: `t${i}`,
      project_id: "p",
      start_date: rnd() < 0.05 ? null : isoAt(start),
      end_date: rnd() < 0.05 ? null : isoAt(start + len * DAY),
      calendar_id: calIds[Math.floor(rnd() * calIds.length)],
    };
    // Part-day dates (release I): the first and last day count only their hours.
    if (rnd() < 0.12) t.start_time = PART_TIMES[Math.floor(rnd() * PART_TIMES.length)]!;
    if (rnd() < 0.12) t.end_time = PART_TIMES[Math.floor(rnd() * PART_TIMES.length)]!;
    tasks.push(t);
  }
  const resources: OverallocResource[] = [];
  const nRes = 2 + Math.floor(rnd() * 6);
  for (let r = 0; r < nRes; r++) {
    resources.push({
      id: `r${r}`,
      // Same names on purpose: ties must order as the day engine orders them.
      name: rnd() < 0.3 ? "Crew" : `Crew ${r}`,
      type: rnd() < 0.1 ? "material" : rnd() < 0.5 ? "work" : null,
      max_units: rnd() < 0.2 ? null : [0.5, 1, 2, 0][Math.floor(rnd() * 4)],
      calendar_id: rnd() < 0.3 ? calIds[3 + Math.floor(rnd() * 3)] : null,
      max_overtime_week: rnd() < 0.4 ? Math.floor(rnd() * 10) : null,
    });
  }
  const assignments: OverallocAssignment[] = [];
  const nA = 5 + Math.floor(rnd() * 40);
  for (let a = 0; a < nA; a++) {
    const task = tasks[Math.floor(rnd() * tasks.length)]!;
    const kind = rnd();
    const days =
      kind < 0.15 && task.start_date
        ? Array.from({ length: 1 + Math.floor(rnd() * 3) }, (_, i) => ({
            date: isoAt(Date.parse(`${task.start_date}T00:00:00Z`) + (i + Math.floor(rnd() * 4)) * DAY),
            hours: Math.floor(rnd() * 10),
            overtime_hours: rnd() < 0.3 ? 2 : 0,
          }))
        : null;
    assignments.push({
      task_id: rnd() < 0.03 ? "missing" : task.id,
      resource_id: rnd() < 0.03 ? "nobody" : resources[Math.floor(rnd() * resources.length)]!.id,
      units: rnd() < 0.05 ? NaN : [0.25, 0.5, 1, 1, 1.5, 0.1][Math.floor(rnd() * 6)]!,
      work_hours: rnd() < 0.3 ? Math.floor(rnd() * 120) : null,
      contour: kind > 0.85 ? ["back_loaded", "bell", "flat", "turtle"][Math.floor(rnd() * 4)] : null,
      days,
      overtime_hours: kind > 0.15 && kind < 0.25 ? Math.floor(rnd() * 20) : null,
    });
  }
  const segments = new Map<string, { start: string; finish: string }[]>();
  const split = tasks.find((t) => t.start_date && t.end_date && t.end_date > t.start_date);
  if (split && rnd() < 0.5) {
    const s = Date.parse(`${split.start_date}T00:00:00Z`);
    segments.set(split.id, [
      { start: isoAt(s), finish: isoAt(s + 2 * DAY) },
      { start: isoAt(s + 6 * DAY), finish: split.end_date! },
    ]);
  }
  return {
    tasks,
    resources,
    assignments,
    calendars: {
      byId: (id) => cals[id] ?? null,
      projectDefault: () => (rnd() < 2 ? null : null),
      hoursPerDay: (t) => (t.calendar_id === "four" ? 10 : null),
      segments: (t) => segments.get(t.id) ?? null,
    },
  };
}

function expectSameAsDayEngine(input: LoadInput, range?: { from: string; to: string }) {
  const day = resourceOverallocation(input);
  const { summary, cells } = intervalOverallocation(input, range);
  expect(summary.cellCount).toBe(day.cells.length);
  expect(summary.over).toEqual(day.over);
  expect(summary.peaks).toEqual(resourcePeaks(day));
  const weeks = weeklyLoad(day);
  expect(Object.keys(summary.weeks).sort()).toEqual([...weeks.keys()].sort());
  for (const [id, m] of weeks) expect(summary.weeks[id]).toEqual([...m.values()]);
  expect(summary.resourceTasks).toEqual(day.resourceTasks);
  expect(summary.overtimeWeeks).toEqual(day.overtimeWeeks);
  if (range) {
    expect(cells).toEqual(day.cells.filter((c) => c.date >= range.from && c.date <= range.to));
  }
  // The month rows agree with the day cells too.
  const fromDays = fromDayEngine(input).summary;
  expect(summary.months).toEqual(fromDays.months);
  expect(summary.first).toBe(fromDays.first);
  expect(summary.last).toBe(fromDays.last);
}

describe("interval resource load matches the day engine", () => {
  it("random projects with every kind of assignment", () => {
    const rnd = rng(21);
    for (let i = 0; i < 250; i++) {
      const input = randomInput(rnd);
      const from = isoAt(BASE + Math.floor(rnd() * 60) * DAY);
      const to = isoAt(Date.parse(`${from}T00:00:00Z`) + Math.floor(rnd() * 60) * DAY);
      expectSameAsDayEngine(input, i % 2 ? { from, to } : undefined);
    }
  });

  it("an Orion-shaped 5,000-task programme", () => {
    const fx = makeFixture({ tasks: 5000, contourRatio: 0.15, seed: 13 });
    const input = fixtureOverallocInput(fx);
    expectSameAsDayEngine(input, { from: "2035-01-01", to: "2035-03-31" });
  }, 60_000);

  it("tasks longer than the day engine spreads (ten years)", () => {
    const input: LoadInput = {
      tasks: [{ id: "long", start_date: "2026-01-05", end_date: "2040-12-31" }],
      resources: [{ id: "r", name: "Crew", max_units: 0.5 }],
      assignments: [
        { task_id: "long", resource_id: "r", units: 1 },
        { task_id: "long", resource_id: "r", units: 1, work_hours: 100 },
      ],
    };
    expectSameAsDayEngine(input, { from: "2035-12-01", to: "2036-02-01" });
  });

  it("a stored start that is not a real day falls back to the day engine", () => {
    const input: LoadInput = {
      tasks: [
        { id: "odd", start_date: "2026-02-30", end_date: "2026-03-10" },
        { id: "ok", start_date: "2026-03-02", end_date: "2026-03-06" },
      ],
      resources: [{ id: "r", name: "Crew", max_units: 1 }],
      assignments: [
        { task_id: "odd", resource_id: "r", units: 1, contour: "bell" },
        { task_id: "ok", resource_id: "r", units: 1 },
      ],
    };
    const day = resourceOverallocation(input);
    const { summary } = intervalOverallocation(input);
    expect(summary.over).toEqual(day.over);
    expect(summary.cellCount).toBe(day.cells.length);
  });

  it("is much smaller than the day cells it summarises", () => {
    const fx = makeFixture({ tasks: 2500, seed: 17 });
    const input = fixtureOverallocInput(fx);
    const day = resourceOverallocation(input);
    const { summary } = intervalOverallocation(input);
    const weekRows = Object.values(summary.weeks).reduce((n, w) => n + w.length, 0);
    expect(weekRows).toBeLessThan(day.cells.length / 3);
  }, 60_000);
});

/** One random edit (new arrays and objects; the old input is untouched). */
function editInput(rnd: () => number, input: LoadInput): LoadInput {
  const tasks = [...input.tasks];
  const resources = [...input.resources];
  const assignments = [...input.assignments];
  const r = rnd();
  if (r < 0.3 && tasks.length) {
    const i = Math.floor(rnd() * tasks.length);
    const t = tasks[i]!;
    const shift = Math.floor(rnd() * 9) - 4;
    const move = (d: string | null) => (d ? isoAt(Date.parse(`${d}T00:00:00Z`) + shift * DAY) : d);
    tasks[i] = { ...t, start_date: move(t.start_date), end_date: rnd() < 0.5 ? move(t.end_date) : t.end_date };
    if (rnd() < 0.2) tasks[i] = { ...tasks[i]!, start_time: rnd() < 0.5 ? null : PART_TIMES[Math.floor(rnd() * PART_TIMES.length)]! };
  } else if (r < 0.45 && tasks.length) {
    const i = Math.floor(rnd() * tasks.length);
    tasks[i] = { ...tasks[i]!, calendar_id: [null, "six", "four", "timed"][Math.floor(rnd() * 4)] };
  } else if (r < 0.7 && assignments.length) {
    const i = Math.floor(rnd() * assignments.length);
    const a = assignments[i]!;
    assignments[i] = {
      ...a,
      units: [0.5, 1, 2, 0.25][Math.floor(rnd() * 4)]!,
      work_hours: rnd() < 0.3 ? Math.floor(rnd() * 80) : a.work_hours,
      contour: rnd() < 0.2 ? "bell" : a.contour,
      overtime_hours: rnd() < 0.1 ? 6 : a.overtime_hours,
    };
  } else if (r < 0.85 && resources.length) {
    const i = Math.floor(rnd() * resources.length);
    const res = resources[i]!;
    resources[i] = {
      ...res,
      max_units: [0.5, 1, 2, null][Math.floor(rnd() * 4)],
      type: rnd() < 0.15 ? (res.type === "material" ? "work" : "material") : res.type,
      max_overtime_week: rnd() < 0.3 ? Math.floor(rnd() * 8) : res.max_overtime_week,
      name: rnd() < 0.1 ? "Crew" : res.name,
    };
  } else if (r < 0.93 && tasks.length) {
    // A new assignment (the full path).
    assignments.push({ task_id: tasks[Math.floor(rnd() * tasks.length)]!.id, resource_id: resources[0]!.id, units: 1 });
  } else if (assignments.length > 1) {
    assignments.splice(Math.floor(rnd() * assignments.length), 1);
  }
  return { ...input, tasks, resources, assignments };
}

describe("incremental resource load matches a full calculation", () => {
  it("random edit sequences", () => {
    const rnd = rng(31);
    for (let s = 0; s < 60; s++) {
      let input = randomInput(rnd);
      let state = loadState(input, { calendarsKey: "cal" });
      for (let e = 0; e < 15; e++) {
        input = editInput(rnd, input);
        state = updateLoad(state, input, { calendarsKey: "cal" });
        const full = intervalOverallocation(input).summary;
        expect(state.result.summary).toEqual(full);
      }
    }
  });

  it("a date change on a 5,000-task programme recalculates only the resources on that task", () => {
    const fx = makeFixture({ tasks: 5000, seed: 19 });
    const input = fixtureOverallocInput(fx);
    const state = loadState(input, { calendarsKey: "cal" });
    const a = input.assignments[500]!;
    const tasks = input.tasks.map((t) =>
      t.id === a.task_id ? { ...t, end_date: isoAt(Date.parse(`${t.end_date}T00:00:00Z`) + 3 * DAY) } : t
    );
    const next = { ...input, tasks };
    const after = updateLoad(state, next, { calendarsKey: "cal" });
    const onTask = new Set(input.assignments.filter((x) => x.task_id === a.task_id).map((x) => x.resource_id));
    expect(after.recalculated).toBe(onTask.size);
    expect(after.result.summary).toEqual(intervalOverallocation(next).summary);
  }, 60_000);

  it("recalculates everything when the calendars change", () => {
    const input = randomInput(rng(5));
    const state = loadState(input, { calendarsKey: "v1" });
    const after = updateLoad(state, input, { calendarsKey: "v2" });
    expect(after.recalculated).toBe(state.recalculated);
  });
});
