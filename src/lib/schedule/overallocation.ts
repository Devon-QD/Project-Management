import type { Contour } from "@/lib/schedule/contours";
import { spreadAssignment, type DayHours, type SpreadSegment } from "@/lib/schedule/timephased";
import { isWorkingDay, type WorkCalendar } from "@/lib/working-days";

export type OverallocTask = {
  id: string;
  start_date: string | null;
  end_date: string | null;
  /** Task's own calendar; null = its project calendar. */
  calendar_id?: string | null;
  project_id?: string;
};

export type OverallocResource = {
  id: string;
  name: string;
  type?: string | null;
  max_units?: number | null;
  user_id?: string | null;
  /** Resource's own working week (e.g. a 6-day crew). */
  calendar_id?: string | null;
};

/**
 * Where working days come from. Without it every task runs Monday–Friday
 * less T&T fixed holidays (lib/working-days).
 */
export type OverallocCalendars = {
  /** A calendar row by id (task or resource `calendar_id`). */
  byId: (calendarId: string) => WorkCalendar | null;
  /** The project calendar for a task that has none of its own. */
  projectDefault: (task: OverallocTask) => WorkCalendar | null;
  /** Hours per day on the task's calendar (8 when unknown). Turns contoured hours into load. */
  hoursPerDay?: (task: OverallocTask) => number | null;
  /** A split task's pieces (`task_segments`); no load falls in its pauses. Null = not split. */
  segments?: (task: OverallocTask) => readonly SpreadSegment[] | null;
};

export type OverallocAssignment = {
  task_id: string;
  resource_id: string;
  units: number;
  work_hours?: number | null;
  contour?: Contour | string | null;
  /** Days a person typed (schedule_assignment_days). */
  days?: readonly DayHours[] | null;
  overtime_hours?: number | null;
};

export type OverallocCell = {
  resourceId: string;
  resourceName: string;
  date: string;
  units: number;
  maxUnits: number;
  /** Regular hours booked that day. */
  hours: number;
};

export type OverallocResult = {
  cells: OverallocCell[];
  over: OverallocCell[];
  /** Work resource id → assigned task ids (drives "show this resource's tasks"). */
  resourceTasks?: Record<string, string[]>;
};

/**
 * Is `date` a day this resource works on this task?
 * - Resource and task both have their own calendar: both must be working
 *   (Microsoft Project's rule).
 * - Only one has its own calendar: that one decides.
 * - Neither: the task's project calendar, else Monday–Friday.
 *
 * Levelling (`leveling.ts`) uses the same rule, so a moved task's load lands
 * on the days this display counts.
 */
export function workingDayTest(
  task: OverallocTask,
  res: OverallocResource,
  calendars: OverallocCalendars | undefined
): (date: string) => boolean {
  const own = (id: string | null | undefined) =>
    id && calendars ? calendars.byId(id) : null;
  const resCal = own(res.calendar_id);
  const taskCal = own(task.calendar_id);
  if (resCal && taskCal) {
    return (d) => isWorkingDay(d, resCal) && isWorkingDay(d, taskCal);
  }
  const cal = resCal ?? taskCal ?? calendars?.projectDefault(task) ?? null;
  return (d) => isWorkingDay(d, cal);
}

/**
 * Sum each work resource's load per day, from the timephased engine
 * (`spreadAssignment`): a flat assignment loads its units on every day its
 * resource works on the task; a contoured or hand-edited one loads its
 * hours ÷ hours per day. Over-allocated when the sum exceeds `max_units`
 * (default 1.0 = 100%). Not levelling — display only.
 */
export function resourceOverallocation(input: {
  tasks: OverallocTask[];
  resources: OverallocResource[];
  assignments: OverallocAssignment[];
  calendars?: OverallocCalendars;
}): OverallocResult {
  return tally(input, (a) => a.resource_id);
}

/**
 * `calendarResource` names the resource whose calendar applies to an
 * assignment. It differs from `resource_id` only when resources were folded
 * across projects (`orgResourceOverallocation`).
 */
function tally(
  input: {
    tasks: OverallocTask[];
    resources: OverallocResource[];
    assignments: OverallocAssignment[];
    calendars?: OverallocCalendars;
  },
  calendarResource: (a: OverallocAssignment) => string,
  calendarResources?: Map<string, OverallocResource>
): OverallocResult {
  const taskById = new Map(input.tasks.map((t) => [t.id, t]));
  const resById = new Map(input.resources.map((r) => [r.id, r]));
  const byKey = new Map<string, OverallocCell>();
  const resourceTasks: Record<string, string[]> = {};

  for (const a of input.assignments) {
    const res = resById.get(a.resource_id);
    if (!res || (res.type && res.type !== "work")) continue;
    const task = taskById.get(a.task_id);
    if (!task?.start_date) continue;
    const maxUnits =
      res.max_units != null && res.max_units > 0 ? res.max_units : 1;
    const list = (resourceTasks[res.id] ??= []);
    if (!list.includes(task.id)) list.push(task.id);
    const calRes =
      calendarResources?.get(calendarResource(a)) ?? res;
    const spread = spreadAssignment(
      {
        units: a.units,
        work_hours: a.work_hours,
        contour: a.contour,
        days: a.days,
        overtime_hours: a.overtime_hours,
      },
      {
        start: task.start_date,
        finish: task.end_date ?? task.start_date,
        segments: input.calendars?.segments?.(task) ?? null,
      },
      { hoursPerDay: input.calendars?.hoursPerDay?.(task) ?? null },
      { works: workingDayTest(task, calRes, input.calendars) }
    );
    for (const day of spread.days) {
      // Days off this resource's calendar are never load (the task sits wholly on them).
      if (day.offCalendar) continue;
      const key = `${res.id}:${day.date}`;
      const row = byKey.get(key);
      if (row) {
        row.units += day.units;
        row.hours += day.hours;
      } else {
        byKey.set(key, {
          resourceId: res.id,
          resourceName: res.name,
          date: day.date,
          units: day.units,
          maxUnits,
          hours: day.hours,
        });
      }
    }
  }

  const cells = [...byKey.values()].sort(
    (a, b) =>
      a.resourceName.localeCompare(b.resourceName) ||
      a.date.localeCompare(b.date)
  );
  const over = cells.filter((c) => c.units > c.maxUnits + 1e-9);
  return { cells, over, resourceTasks };
}

/**
 * Same person on two projects (shared `user_id`) sums units against one max.
 * Resources without a user stay project-scoped — names are not invented as identity.
 * Not levelling — display only.
 */
export function foldOrgResources(resources: OverallocResource[]): {
  resources: OverallocResource[];
  remap: Map<string, string>;
} {
  const remap = new Map<string, string>();
  const folded = new Map<string, OverallocResource>();
  for (const r of resources) {
    const id = r.user_id ? `user:${r.user_id}` : r.id;
    remap.set(r.id, id);
    const maxUnits =
      r.max_units != null && r.max_units > 0 ? r.max_units : 1;
    const prev = folded.get(id);
    if (!prev) {
      folded.set(id, {
        id,
        name: r.name,
        type: r.type ?? "work",
        max_units: maxUnits,
        user_id: r.user_id ?? null,
      });
    } else {
      prev.max_units = Math.max(prev.max_units ?? 1, maxUnits);
    }
  }
  return { resources: [...folded.values()], remap };
}

export function orgResourceOverallocation(input: {
  tasks: OverallocTask[];
  resources: OverallocResource[];
  assignments: OverallocAssignment[];
  calendars?: OverallocCalendars;
}): OverallocResult {
  const { resources, remap } = foldOrgResources(input.resources);
  // Each project's resource row keeps its own calendar after folding.
  const original = new Map(input.resources.map((r) => [r.id, r]));
  const sourceOf = new Map<OverallocAssignment, string>();
  const assignments = input.assignments.map((a) => {
    const folded = {
      ...a,
      resource_id: remap.get(a.resource_id) ?? a.resource_id,
    };
    sourceOf.set(folded, a.resource_id);
    return folded;
  });
  return tally(
    { tasks: input.tasks, resources, assignments, calendars: input.calendars },
    (a) => sourceOf.get(a) ?? a.resource_id,
    original
  );
}

export type ResourcePeak = {
  resourceId: string;
  name: string;
  /** Highest daily load as a fraction of max units (3 = 300%). */
  peak: number;
  maxUnits: number;
  /** Days where assigned units exceed max units. */
  overDays: number;
};

/** One row per resource, worst first. */
export function resourcePeaks(result: OverallocResult): ResourcePeak[] {
  const byRes = new Map<string, ResourcePeak>();
  for (const c of result.cells) {
    const load = c.maxUnits > 0 ? c.units / c.maxUnits : c.units;
    const over = c.units > c.maxUnits + 1e-9 ? 1 : 0;
    const prev = byRes.get(c.resourceId);
    if (!prev) {
      byRes.set(c.resourceId, {
        resourceId: c.resourceId,
        name: c.resourceName,
        peak: load,
        maxUnits: c.maxUnits,
        overDays: over,
      });
    } else {
      prev.peak = Math.max(prev.peak, load);
      prev.overDays += over;
    }
  }
  return [...byRes.values()].sort(
    (a, b) => b.peak - a.peak || b.overDays - a.overDays || a.name.localeCompare(b.name)
  );
}

/** Monday on or before `day` (days since 1970-01-01, a Thursday). */
export function mondayOf(day: number) {
  return day - ((day + 3) % 7);
}

export type WeekLoad = { week: number; peak: number; overDays: number; units: number; maxUnits: number };

/** resourceId → (Monday day number → that week's worst day). */
export function weeklyLoad(result: OverallocResult): Map<string, Map<number, WeekLoad>> {
  const out = new Map<string, Map<number, WeekLoad>>();
  for (const c of result.cells) {
    const day = Math.floor(Date.parse(`${c.date.slice(0, 10)}T00:00:00Z`) / 86_400_000);
    const week = mondayOf(day);
    const load = c.maxUnits > 0 ? c.units / c.maxUnits : c.units;
    let weeks = out.get(c.resourceId);
    if (!weeks) out.set(c.resourceId, (weeks = new Map()));
    const prev = weeks.get(week);
    const over = c.units > c.maxUnits + 1e-9 ? 1 : 0;
    if (!prev) weeks.set(week, { week, peak: load, overDays: over, units: c.units, maxUnits: c.maxUnits });
    else {
      if (load > prev.peak) {
        prev.peak = load;
        prev.units = c.units;
      }
      prev.overDays += over;
    }
  }
  return out;
}

/** "300%" — never capped, so a small overload and a severe one look different. */
export function loadPercent(peak: number) {
  return `${Math.round(peak * 100)}%`;
}
