/**
 * The critical path's inputs for a project's tasks (1.32.0). The Gantt,
 * formula fields ([Total Slack], [Free Slack], [Critical]), the project
 * header and reports, the dependency graph and the import check all build
 * their CPM here and run it on the same engine, so they show the same
 * critical tasks and the same float.
 *
 * Pure (no stores), so the browser can run it too; callers pass the
 * calendar lookups.
 *
 * The rules, as Microsoft Project and auto-schedule apply them:
 * - Each task counts working days on its own calendar (its own, else the
 *   project's), and tasks on different calendars meet through dates
 *   (cpm-calendars.ts). Float is in working days on the task's calendar.
 * - Durations are each task's working days start to finish (fractional for
 *   a part-day task, 1.25); a split task counts its whole span.
 * - A milestone (flagged, starting and finishing on one day) takes no time.
 * - Links are FS / SS / FF / SF with lag; a lag in hours counts at the
 *   project's hours per day.
 * - Constraint dates and deadlines count on the task's calendar: a deadline
 *   caps the late finish, so finishing after it gives negative float.
 *   Contract-generated tasks work to their contract deadline.
 * - Cancelled and N/A tasks, and deleted ones, are left out: they neither
 *   drive other tasks nor count as critical.
 * - An automatic task with no predecessor starts at the project's first start.
 *   A manual task (or one with no mode) sits on the date it was given, as
 *   Project's manually scheduled tasks do (1.57).
 * - Started tasks count from their actual start, and finished ones have no
 *   float and are never critical (1.57).
 * - Summaries come from the tasks under them, which their links hold
 *   (cpm-summary.ts, 1.57).
 */
import {
  cpmConstraintOffset,
  cpmDeadlineOffset,
  cpmLinks,
  cpmTaskDuration,
  type CpmOptions,
  type CpmTask,
} from "@/lib/schedule/cpm";
import { hasTimes, toWorkOffset, workClock } from "@/lib/schedule/part-day";
import { deadlineDate } from "@/lib/schedule/deadline";
import type { TimedWorkCalendar } from "@/lib/schedule/working-time";
import { BUILT_IN_CALENDAR, type WorkCalendar } from "@/lib/working-days";
import type { Task } from "@/modules/tasks/store";

/** The task fields the critical path reads. */
export type CpmSourceTask = Pick<
  Task,
  | "id"
  | "status"
  | "start_date"
  | "end_date"
  | "dependencies"
  | "constraint_type"
  | "constraint_date"
> &
  Partial<
    Pick<
      Task,
      "parent_id" | "progress" | "actual_start" | "actual_finish" | "schedule_mode" | "deleted_at" | "start_time" | "end_time" | "milestone" | "calendar_id" | "deadline" | "contract_deadline_id" | "inactive"
    >
  >;

/** Where a task's calendar and hours come from. */
export type CpmLookups = {
  /** The task's working calendar: its own, else the project's (null = built-in). */
  calendarFor: (calendarId: string | null | undefined, task: CpmSourceTask) => WorkCalendar | TimedWorkCalendar | null;
  /** Hours per day on that calendar (8 when unset). */
  hoursPerDayFor?: (calendarId: string | null | undefined, task: CpmSourceTask) => number | null | undefined;
  /** Hours per day a lag in hours converts at: the project calendar's. */
  lagHoursPerDay?: number | null;
  /** Task id → its contract deadline date (`contractDeadlineDates`). */
  contractDeadlines?: Readonly<Record<string, string>> | null;
};

export type ScheduleCpmInput = { tasks: CpmTask[] } & Required<CpmOptions>;

/** Cancelled and N/A tasks carry no schedule weight and drive nothing. */
export function inactiveForCpm(t: Pick<CpmSourceTask, "status" | "deleted_at" | "inactive">): boolean {
  // Inactive (1.45, Project's Active = No): out of the network, as N/A.
  return Boolean(t.deleted_at) || t.status === "cancelled" || t.status === "na" || t.inactive === true;
}

/**
 * A milestone takes no time when it starts and finishes on one day (or has
 * no dates): Project lets any task carry the flag.
 */
export function zeroLengthMilestone(t: Pick<CpmSourceTask, "milestone" | "start_date" | "end_date">): boolean {
  if (!t.milestone) return false;
  return !t.start_date || !t.end_date || t.start_date.slice(0, 10) === t.end_date.slice(0, 10);
}

/** Finished: the app's own rule, or the file's actual finish. */
export function finishedForCpm(t: Pick<CpmSourceTask, "status" | "progress" | "actual_finish">): boolean {
  return t.status === "done" || (t.progress ?? 0) >= 100 || Boolean(t.actual_finish);
}

/**
 * Where a task's start is fixed, as a working-day offset from the origin: a
 * started task's start, or a manual task's own date. Null when links place it.
 */
function pinOf(
  t: CpmSourceTask,
  origin: string,
  calendar: WorkCalendar | null,
  hpd: number | null,
  logicOnly: boolean
): number | null {
  if (!t.start_date) return null;
  const started = finishedForCpm(t) || Boolean(t.actual_start) || (t.progress ?? 0) > 0;
  if (!started && (logicOnly || t.schedule_mode === "auto")) return null;
  if (!hasTimes(t)) return cpmConstraintOffset(origin, "SNET", t.start_date, calendar ?? BUILT_IN_CALENDAR);
  return toWorkOffset(t.start_date, t.start_time, workClock(origin, calendar, hpd));
}

/** The CPM run for these tasks: run it with `computeCpm(input.tasks, input)`. */
export function scheduleCpmInput(
  tasks: readonly CpmSourceTask[],
  lookups: CpmLookups,
  opts: {
    /** Let links place manual tasks too: "what would move if this slipped" (the critical path test). */
    logicOnly?: boolean;
  } = {}
): ScheduleCpmInput {
  const live = tasks.filter((t) => !inactiveForCpm(t));
  const origin =
    live
      .map((t) => t.start_date)
      .filter((d): d is string => Boolean(d))
      .sort()[0] ?? null;
  const out: CpmTask[] = new Array(live.length);
  for (let i = 0; i < live.length; i++) {
    const t = live[i]!;
    const calendar = lookups.calendarFor(t.calendar_id, t);
    const hpd = lookups.hoursPerDayFor?.(t.calendar_id, t) ?? null;
    // No calendar means the built-in one, as on every other screen (1.57;
    // whole days used to count weekends here).
    const days = calendar ?? BUILT_IN_CALENDAR;
    out[i] = {
      id: t.id,
      // Part-day tasks (1.25) take fractional working days; whole days as before.
      duration_days: cpmTaskDuration(t, hasTimes(t) ? calendar : days, hpd),
      milestone: zeroLengthMilestone(t),
      links: cpmLinks(t.dependencies, lookups.lagHoursPerDay),
      constraint: {
        type: t.constraint_type,
        offset: origin ? cpmConstraintOffset(origin, t.constraint_type, t.constraint_date, days) : null,
      },
      deadline: origin ? cpmDeadlineOffset(origin, deadlineDate(t, lookups.contractDeadlines), days) : null,
      calendar,
      hoursPerDay: hpd,
      pin: origin ? pinOf(t, origin, calendar, hpd, opts.logicOnly === true) : null,
      done: finishedForCpm(t),
      parent: t.parent_id ?? null,
      start: t.start_date,
    };
  }
  return { tasks: out, origin };
}

/**
 * Calendars and hours for a project's tasks, as plain data the browser can
 * take (`cpmLookupsFrom` turns it back into lookups).
 */
export type CpmCalendarContext = {
  /** Calendar id → calendar, for the calendars tasks name. */
  calendars: Record<string, WorkCalendar | TimedWorkCalendar>;
  /** Calendar id → hours per day. */
  hours: Record<string, number>;
  /** The project's calendar (null = built-in) and its hours per day. */
  project: WorkCalendar | TimedWorkCalendar | null;
  projectHours: number;
  contractDeadlines: Record<string, string>;
};

export function cpmLookupsFrom(ctx: CpmCalendarContext): CpmLookups {
  return {
    calendarFor: (id) => (id ? ctx.calendars[id] : undefined) ?? ctx.project,
    hoursPerDayFor: (id) => (id ? ctx.hours[id] : undefined) ?? ctx.projectHours,
    lagHoursPerDay: ctx.projectHours,
    contractDeadlines: ctx.contractDeadlines,
  };
}
