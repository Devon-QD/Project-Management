/**
 * The calendar index (working-days.ts, 1.25 performance work) must not
 * change any scheduling, resource or financial figure.
 *
 * Every engine that counts working days runs twice on the same synthetic
 * programmes: once on the current calendar code and once on the 1.24.1
 * calendar code (`__fixtures__/working-days-1.24.1.ts`, verbatim), swapped
 * in underneath the engines with a module mock. Every answer must be deeply
 * equal: CPM input (durations, constraint and deadline offsets), CPM, link
 * warnings, a full automatic reschedule, over-allocation (day cells and the
 * interval engine), levelling, durations and finishes, cost loading (total,
 * by task, cost code, week, day and assignment) and planned value by date.
 *
 * A call counter on the 1.24.1 module proves the engines really ran on it.
 */
import { describe, expect, it, vi } from "vitest";

import { fixtureAutoTasks, fixtureCalendars, fixtureCpmInput, fixtureOverallocInput } from "@/lib/perf/engines";
import { makeFixture, type Fixture, type FixtureSpec } from "@/lib/perf/fixtures";
import type { CostLoadingInput } from "@/lib/schedule/cost-loading";
import type { LevelInput } from "@/lib/schedule/leveling";
import type { WorkCalendar } from "@/lib/working-days";

type OldModule = typeof import("@/lib/schedule/__fixtures__/working-days-1.24.1");

const calls = { n: 0 };

async function engines(original: boolean) {
  vi.resetModules();
  if (original) {
    vi.doMock("@/lib/working-days", async () => {
      const actual = await vi.importActual<typeof import("@/lib/working-days")>("@/lib/working-days");
      const old = await vi.importActual<OldModule>("@/lib/schedule/__fixtures__/working-days-1.24.1");
      const isWorkingDay: OldModule["isWorkingDay"] = (date, calendar) => {
        calls.n += 1;
        return old.isWorkingDay(date, calendar);
      };
      const countWorkingDays: OldModule["countWorkingDays"] = (...args) => {
        calls.n += 1;
        return old.countWorkingDays(...args);
      };
      return {
        ...actual,
        ...old,
        isWorkingDay,
        countWorkingDays,
        // The two by-number helpers the index added, answered day by day by
        // the 1.24.1 rule (the interval resource engine uses them).
        workingDayNumberTest: (calendar?: WorkCalendar | null) => (k: number) =>
          isWorkingDay(actual.dayNumberIso(k), calendar),
        countWorkingDayNumbers: (a: number, b: number, calendar?: WorkCalendar | null) =>
          b < a ? 0 : countWorkingDays(actual.dayNumberIso(a), actual.dayNumberIso(b), calendar),
      };
    });
  } else {
    vi.doUnmock("@/lib/working-days");
  }
  return {
    cpm: await import("@/lib/schedule/cpm"),
    auto: await import("@/lib/schedule/auto-schedule"),
    over: await import("@/lib/schedule/overallocation"),
    intervals: await import("@/lib/schedule/load-intervals"),
    level: await import("@/lib/schedule/leveling"),
    effort: await import("@/lib/schedule/effort"),
    cost: await import("@/lib/schedule/cost-loading"),
    perf: await import("@/lib/perf/engines"),
  };
}

type Engines = Awaited<ReturnType<typeof engines>>;

function levelInput(fx: Fixture): LevelInput {
  const { byId, calFor, project } = fixtureCalendars(fx);
  const hours = new Map(fx.calendars.map((c) => [c.id, c.hours_per_day]));
  return {
    tasks: fx.tasks.map((t) => ({
      id: t.id,
      title: t.title,
      start: t.start_date,
      finish: t.end_date,
      parent_id: t.parent_id,
      calendar: calFor(t.calendar_id),
      ownCalendar: Boolean(t.calendar_id),
      hoursPerDay: (t.calendar_id ? hours.get(t.calendar_id) : null) ?? fx.calendars[0]?.hours_per_day ?? null,
      links: t.dependencies.map((d) => ({ id: d.depends_on_task_id, type: d.type, lag: d.lag_days })),
      constraint_type: t.constraint_type,
      constraint_date: t.constraint_date,
      status: t.status,
      progress: t.progress,
      actual_start: t.actual_start,
      milestone: t.milestone,
      deadline: t.deadline,
    })),
    resources: fx.resources.map((r) => ({
      id: r.id,
      name: r.name,
      type: r.type,
      max_units: r.max_units,
      user_id: r.user_id,
      calendar: r.calendar_id ? (byId.get(r.calendar_id) ?? null) : null,
    })),
    assignments: fx.assignments.map((a) => ({
      task_id: a.task_id,
      resource_id: a.resource_id,
      units: a.units,
      work_hours: a.work_hours,
      contour: a.contour,
    })),
    projectCalendar: project,
    options: { mode: "allow_finish", statusDate: "2027-03-01" },
  };
}

function costInput(fx: Fixture): CostLoadingInput {
  const { byId, calFor } = fixtureCalendars(fx);
  const hours = new Map(fx.calendars.map((c) => [c.id, c.hours_per_day]));
  const taskById = new Map(fx.tasks.map((t) => [t.id, t]));
  return {
    tasks: fx.tasks.map((t) => ({
      id: t.id,
      parent_id: t.parent_id,
      start_date: t.start_date,
      end_date: t.end_date,
      cost_amount: t.cost_amount,
      cost_code_id: t.parent_id ? `cc-${t.parent_id}` : null,
    })),
    resources: fx.resources.map((r) => ({
      id: r.id,
      type: r.type,
      standard_rate: r.standard_rate,
      cost_per_use: r.type === "work" ? 0 : 15,
      calendar_id: r.calendar_id,
    })),
    assignments: fx.assignments.map((a) => ({
      task_id: a.task_id,
      resource_id: a.resource_id,
      units: a.units,
      work_hours: a.work_hours,
      contour: a.contour,
    })),
    rates: fx.resources.flatMap((r) =>
      r.rates.map((x) => ({ resource_id: r.id, effective_from: x.from, standard_rate: x.standard_rate, overtime_rate: r.overtime_rate }))
    ),
    calendarFor: (t) => {
      const ft = taskById.get(t.id);
      const id = ft?.calendar_id ?? null;
      return {
        calendar: calFor(id),
        hoursPerDay: (id ? hours.get(id) : null) ?? fx.calendars[0]?.hours_per_day ?? 8,
        own: Boolean(id),
      };
    },
    resourceCalendar: (r) => (r.calendar_id ? (byId.get(r.calendar_id) ?? null) : null),
    today: "2027-03-01",
  };
}

/** Everything each engine answers for one fixture. */
function answers(e: Engines, fx: Fixture) {
  const cpmInput = e.perf.fixtureCpmInput(fx);
  const autoTasks = e.perf.fixtureAutoTasks(fx);
  const oaInput = e.perf.fixtureOverallocInput(fx);
  const { calFor } = fixtureCalendars(fx);
  const overalloc = e.over.resourceOverallocation(oaInput);
  const cost = e.cost.costLoad(costInput(fx));
  const asOf = ["2026-01-05", "2027-03-01", "2028-07-14", "2031-12-31"];
  return {
    cpmInput,
    cpm: e.cpm.computeCpm(cpmInput),
    warnings: e.auto.linkWarnings({ tasks: autoTasks, projectStart: fx.projectStart, statusDate: "2027-03-01" }),
    reschedule: e.auto.autoSchedule({
      tasks: autoTasks,
      projectStart: fx.projectStart,
      statusDate: "2027-03-01",
      asAuto: new Set(fx.tasks.map((t) => t.id)),
    }),
    overalloc,
    weekly: e.over.weeklyLoad(overalloc),
    peaks: e.over.resourcePeaks(overalloc),
    intervals: e.intervals.intervalOverallocation(oaInput),
    level: e.level.levelResources(levelInput(fx)),
    durations: fx.tasks.map((t) => {
      const cal = calFor(t.calendar_id);
      const d = e.effort.workingDurationDays(t.start_date, t.end_date, cal);
      return [d, t.start_date ? e.effort.finishFromDuration(t.start_date, d + 3, cal) : null];
    }),
    cost,
    plannedValue: asOf.map((d) => e.cost.costThrough(cost, d)),
  };
}

const PROGRAMMES: { name: string; spec: FixtureSpec }[] = [
  { name: "Orion shape, 8 years", spec: { tasks: 360, years: 8, seed: 11 } },
  {
    name: "dense calendars, half automatic, much under way",
    spec: { tasks: 240, years: 4, calendars: 8, holidaysPerYear: 25, autoRatio: 0.5, underWayRatio: 0.3, contourRatio: 0.3, seed: 29 },
  },
  { name: "many resources, long tasks", spec: { tasks: 200, years: 5, resourcesPerTask: 0.2, assignmentsPerTask: 3, maxDurationDays: 180, seed: 53 } },
];

describe("calendar index changes no engine's answer", () => {
  for (const { name, spec } of PROGRAMMES) {
    it(
      name,
      async () => {
        const fx = makeFixture(spec);
        const current = answers(await engines(false), fx);
        calls.n = 0;
        const original = answers(await engines(true), fx);
        vi.doUnmock("@/lib/working-days");
        vi.resetModules();
        expect(calls.n).toBeGreaterThan(fx.tasks.length);
        // Something to compare in every part (not vacuous).
        expect(current.cpm.length).toBe(fx.tasks.length);
        expect(current.overalloc.cells.length).toBeGreaterThan(0);
        expect(current.cost.total).toBeGreaterThan(0);
        expect(current.cost.byDay.length).toBeGreaterThan(0);
        expect(current).toEqual(original);
      },
      180_000
    );
  }

  it("fixture helpers used here match the benchmark's", () => {
    const fx = makeFixture({ tasks: 40, years: 2, seed: 3 });
    expect(fixtureCpmInput(fx)).toHaveLength(40);
    expect(fixtureAutoTasks(fx)).toHaveLength(40);
    expect(fixtureOverallocInput(fx).assignments).toHaveLength(fx.assignments.length);
  });
});
