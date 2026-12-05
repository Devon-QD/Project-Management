/**
 * The schedule engines' inputs built from a synthetic fixture, the same way
 * the Schedule page builds them from stores (`projectCpm`, `autoTasksOf`,
 * `overallocCalendars`). Benchmarks and equivalence tests share these, so
 * both measure what the page runs.
 */
import type { AutoTask } from "@/lib/schedule/auto-schedule";
import {
  cpmConstraintOffset,
  cpmDeadlineOffset,
  cpmDurationDays,
  cpmLinks,
  type CpmTask,
} from "@/lib/schedule/cpm";
import type {
  OverallocAssignment,
  OverallocCalendars,
  OverallocResource,
  OverallocTask,
} from "@/lib/schedule/overallocation";
import type { WorkCalendar } from "@/lib/working-days";
import type { Fixture, FixtureTask } from "@/lib/perf/fixtures";

/** Calendar lookup as `memoTaskWorkCalendar`: own calendar, else the project's (the first). */
export function fixtureCalendars(fx: Fixture) {
  const byId = new Map<string, WorkCalendar>(fx.calendars.map((c) => [c.id, c]));
  const project = fx.calendars[0] ?? null;
  const calFor = (id: string | null | undefined): WorkCalendar | null =>
    (id ? byId.get(id) : null) ?? project;
  return { byId, project, calFor };
}

/** `projectCpm`'s input for the fixture. */
export function fixtureCpmInput(fx: Fixture, tasks: readonly FixtureTask[] = fx.tasks): CpmTask[] {
  const { calFor } = fixtureCalendars(fx);
  const origin = tasks
    .map((t) => t.start_date)
    .filter((d): d is string => Boolean(d))
    .sort()[0];
  return tasks.map((t) => ({
    id: t.id,
    duration_days: cpmDurationDays(t.start_date, t.end_date, calFor(t.calendar_id)),
    links: cpmLinks(t.dependencies),
    constraint: {
      type: t.constraint_type,
      offset: origin ? cpmConstraintOffset(origin, t.constraint_type, t.constraint_date, calFor(t.calendar_id)) : null,
    },
    deadline: origin ? cpmDeadlineOffset(origin, t.deadline, calFor(t.calendar_id)) : null,
  }));
}

/** `autoTasksOf`'s output for the fixture. */
export function fixtureAutoTasks(fx: Fixture, tasks: readonly FixtureTask[] = fx.tasks): AutoTask[] {
  const { calFor } = fixtureCalendars(fx);
  return tasks.map((t) => ({
    id: t.id,
    title: t.title,
    parent_id: t.parent_id,
    start: t.start_date,
    finish: t.end_date,
    schedule_mode: t.schedule_mode,
    calendar: calFor(t.calendar_id),
    links: cpmLinks(t.dependencies),
    constraint_type: t.constraint_type,
    constraint_date: t.constraint_date,
    deadline: t.deadline,
    milestone: t.milestone,
    status: t.status,
    progress: t.progress,
    actual_start: t.actual_start,
    actual_finish: t.actual_finish,
    date_locked: null,
    leveling_delay: null,
  }));
}

/** `resourceOverallocation`'s input for the fixture. */
export function fixtureOverallocInput(fx: Fixture): {
  tasks: OverallocTask[];
  resources: OverallocResource[];
  assignments: OverallocAssignment[];
  calendars: OverallocCalendars;
} {
  const { byId, project } = fixtureCalendars(fx);
  const hours = new Map(fx.calendars.map((c) => [c.id, c.hours_per_day]));
  return {
    tasks: fx.tasks.map((t) => ({
      id: t.id,
      start_date: t.start_date,
      end_date: t.end_date,
      calendar_id: t.calendar_id,
      project_id: t.project_id,
    })),
    resources: fx.resources.map((r) => ({
      id: r.id,
      name: r.name,
      type: r.type,
      max_units: r.max_units,
      user_id: r.user_id,
      calendar_id: r.calendar_id,
    })),
    assignments: fx.assignments.map((a) => ({
      task_id: a.task_id,
      resource_id: a.resource_id,
      units: a.units,
      work_hours: a.work_hours,
      contour: a.contour,
    })),
    calendars: {
      byId: (id) => byId.get(id) ?? null,
      projectDefault: () => project,
      hoursPerDay: (t) => (t.calendar_id ? hours.get(t.calendar_id) : null) ?? fx.calendars[0]?.hours_per_day ?? null,
      segments: () => null,
    },
  };
}
