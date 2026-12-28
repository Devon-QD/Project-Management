import { hasAvailability, mergeAvailability, unitsOn, type AvailabilityPeriod } from "@/lib/schedule/availability";
import type { Contour } from "@/lib/schedule/contours";
import { spreadAssignment, type DayHours, type SpreadSegment } from "@/lib/schedule/timephased";
import { bothCalendarsHoursOn, calendarHoursOn } from "@/lib/schedule/working-time";
import { isWorkingDay, type WorkCalendar } from "@/lib/working-days";

export type OverallocTask = {
  id: string;
  start_date: string | null;
  end_date: string | null;
  /** Part-day dates (release I): a 4 h job loads half its day. Null = whole days. */
  start_time?: string | null;
  end_time?: string | null;
  /** Task's own calendar; null = its project calendar. */
  calendar_id?: string | null;
  project_id?: string;
};

/** The "Unassigned" row Project files carry for work nobody has been given (its resource UID). */
const UNASSIGNED_UID = -65535;

/**
 * Whether a resource can be overloaded: a person or crew. Materials, costs
 * and the "Unassigned" placeholder have no limit, so they never count as
 * over-allocated and levelling never moves a task for them (1.57).
 */
export function carriesLoad(r: { type?: string | null; msp_uid?: number | null }): boolean {
  return (!r.type || r.type === "work") && r.msp_uid !== UNASSIGNED_UID;
}

export type OverallocResource = {
  id: string;
  name: string;
  type?: string | null;
  /** The file's resource UID; tells the "Unassigned" placeholder apart. */
  msp_uid?: number | null;
  max_units?: number | null;
  /** Units over time (1.40); none = `max_units` for all time (lib/schedule/availability). */
  availability?: readonly AvailabilityPeriod[] | null;
  user_id?: string | null;
  /** Resource's own working week (e.g. a 6-day crew). */
  calendar_id?: string | null;
  /**
   * Most planned overtime hours a week (labour rules, union agreements).
   * Null = no cap. Overtime never counts against `max_units`; going over
   * this cap is over-allocation instead.
   */
  max_overtime_week?: number | null;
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
  /** Planned overtime hours that day (absent = none). Not load. */
  overtime?: number;
  /**
   * Set when this day's overtime is in a week over the resource's overtime
   * cap: why it is over-allocated ("Overtime cap 10 h/week: 14 h planned").
   */
  overtimeCap?: string;
};

/** A week with planned overtime on a resource that has an overtime cap. */
export type OvertimeWeek = {
  resourceId: string;
  resourceName: string;
  /** Monday, YYYY-MM-DD. */
  week: string;
  /** Planned overtime hours that week. */
  hours: number;
  /** The resource's cap, hours a week. */
  cap: number;
  over: boolean;
  /** "Overtime cap 10 h/week: 14 h planned". */
  reason: string;
};

const fmtH = (n: number) => String(Math.round(n * 10) / 10);

/** "Overtime cap 10 h/week" (with what is planned when given). */
export function overtimeCapReason(cap: number, planned?: number): string {
  const base = `Overtime cap ${fmtH(cap)} h/week`;
  return planned == null ? base : `${base}: ${fmtH(planned)} h planned`;
}

/** Over-allocated: above max units, or overtime in a week over the cap. */
export function isOverCell(c: Pick<OverallocCell, "units" | "maxUnits" | "overtimeCap">): boolean {
  return c.units > c.maxUnits + 1e-9 || Boolean(c.overtimeCap);
}

/** Monday of the week `iso` falls in (YYYY-MM-DD). */
function mondayIso(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  const dow = d.getUTCDay();
  d.setUTCDate(d.getUTCDate() + (dow === 0 ? -6 : 1 - dow));
  return d.toISOString().slice(0, 10);
}

export type OverallocResult = {
  cells: OverallocCell[];
  over: OverallocCell[];
  /** Work resource id → assigned task ids (drives "show this resource's tasks"). */
  resourceTasks?: Record<string, string[]>;
  /** Weeks with planned overtime on capped resources (absent when none). */
  overtimeWeeks?: OvertimeWeek[];
  /**
   * The load without its day cells (1.48.0): set on what the Gantt receives.
   * `cells` and `over` are then empty (the days stayed on the server);
   * `resourcePeaks`, `weeklyLoad`, `loadCellCount` and `loadResourceName`
   * answer from here exactly as they would from the cells.
   */
  overview?: LoadOverview;
};

/** See `OverallocResult.overview`. */
export type LoadOverview = {
  /** Resource-days with load (`cells.length`). */
  cellCount: number;
  /** As `resourcePeaks`, worst first. */
  peaks: ResourcePeak[];
  /** As `weeklyLoad`: resource id → its weeks in date order. */
  weeks: Record<string, WeekLoad[]>;
  /** Resource id → name, for resources with load. */
  names: Record<string, string>;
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
 * Hours the resource works on a day of this task, from calendar working
 * times (release H), by the same rule as `workingDayTest`: both calendars
 * (the shorter day) when both are set, else the one that is set, else the
 * project's. Null when none of them holds working times, so every working
 * day is a standard day of hours per day, as before.
 */
export function workingHoursTest(
  task: OverallocTask,
  res: OverallocResource,
  calendars: OverallocCalendars | undefined
): ((date: string) => number) | null {
  const own = (id: string | null | undefined) =>
    id && calendars ? calendars.byId(id) : null;
  const resCal = own(res.calendar_id);
  const taskCal = own(task.calendar_id);
  if (resCal && taskCal) {
    const hpd = calendars?.hoursPerDay?.(task) ?? null;
    return bothCalendarsHoursOn(resCal, taskCal, hpd && hpd > 0 ? hpd : 8);
  }
  return calendarHoursOn(resCal ?? taskCal ?? calendars?.projectDefault(task) ?? null);
}

/**
 * Sum each work resource's load per day, from the timephased engine
 * (`spreadAssignment`): a flat assignment loads its units on every day its
 * resource works on the task; a contoured or hand-edited one loads its
 * hours ÷ hours per day. Over-allocated when the sum exceeds `max_units`
 * (default 1.0 = 100%). Planned overtime is not load: it is summed per
 * week instead, and a week over the resource's `max_overtime_week` makes
 * its overtime days over-allocated ("Overtime cap 10 h/week"). Not
 * levelling — display only.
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
 * One assignment's days, hours and load, as over-allocation counts them
 * (`calRes` is the resource whose calendar applies). The interval engine
 * (load-intervals.ts) calls this too, so both read the same numbers.
 */
export function assignmentLoad(
  a: OverallocAssignment,
  task: OverallocTask,
  calRes: OverallocResource,
  calendars: OverallocCalendars | undefined
) {
  return spreadAssignment(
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
      segments: calendars?.segments?.(task) ?? null,
      start_time: task.start_time ?? null,
      end_time: task.end_date ? (task.end_time ?? null) : null,
    },
    { hoursPerDay: calendars?.hoursPerDay?.(task) ?? null },
    {
      works: workingDayTest(task, calRes, calendars),
      hoursOn: workingHoursTest(task, calRes, calendars),
      timesCalendar:
        task.start_time || task.end_time
          ? ((task.calendar_id ? calendars?.byId(task.calendar_id) : null) ??
            calendars?.projectDefault(task) ??
            null)
          : null,
    }
  );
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
    if (!res || !carriesLoad(res)) continue;
    const task = taskById.get(a.task_id);
    if (!task?.start_date) continue;
    const list = (resourceTasks[res.id] ??= []);
    if (!list.includes(task.id)) list.push(task.id);
    const calRes =
      calendarResources?.get(calendarResource(a)) ?? res;
    const spread = assignmentLoad(a, task, calRes, input.calendars);
    for (const day of spread.days) {
      // Days off this resource's calendar are never load (the task sits wholly on them).
      if (day.offCalendar) continue;
      const key = `${res.id}:${day.date}`;
      const row = byKey.get(key);
      if (row) {
        row.units += day.units;
        row.hours += day.hours;
        if (day.overtime > 0) row.overtime = (row.overtime ?? 0) + day.overtime;
      } else {
        byKey.set(key, {
          resourceId: res.id,
          resourceName: res.name,
          date: day.date,
          units: day.units,
          maxUnits: unitsOn(res, day.date),
          hours: day.hours,
          ...(day.overtime > 0 ? { overtime: day.overtime } : {}),
        });
      }
    }
  }

  const cells = [...byKey.values()].sort(
    (a, b) =>
      a.resourceName.localeCompare(b.resourceName) ||
      a.date.localeCompare(b.date)
  );
  const overtimeWeeks = capOvertime(cells, resById);
  const over = cells.filter(isOverCell);
  return overtimeWeeks.length
    ? { cells, over, resourceTasks, overtimeWeeks }
    : { cells, over, resourceTasks };
}

/**
 * Weekly overtime against each capped resource's `max_overtime_week`:
 * marks the overtime days of a week over the cap (`overtimeCap`) and
 * returns every capped week that has overtime.
 */
function capOvertime(cells: OverallocCell[], resById: Map<string, OverallocResource>): OvertimeWeek[] {
  const weeks = new Map<string, { cells: OverallocCell[]; hours: number }>();
  for (const c of cells) {
    if (!(c.overtime && c.overtime > 0)) continue;
    const cap = resById.get(c.resourceId)?.max_overtime_week;
    if (cap == null || !Number.isFinite(cap) || cap < 0) continue;
    const key = `${c.resourceId}|${mondayIso(c.date)}`;
    const w = weeks.get(key) ?? { cells: [], hours: 0 };
    w.cells.push(c);
    w.hours += c.overtime;
    weeks.set(key, w);
  }
  const out: OvertimeWeek[] = [];
  for (const [key, w] of weeks) {
    const res = resById.get(w.cells[0]!.resourceId)!;
    const cap = res.max_overtime_week!;
    const over = w.hours > cap + 1e-6;
    const reason = overtimeCapReason(cap, w.hours);
    if (over) for (const c of w.cells) c.overtimeCap = reason;
    out.push({
      resourceId: res.id,
      resourceName: w.cells[0]!.resourceName,
      week: key.split("|")[1]!,
      hours: w.hours,
      cap,
      over,
      reason,
    });
  }
  return out.sort((a, b) => a.resourceName.localeCompare(b.resourceName) || a.week.localeCompare(b.week));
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
  const members = new Map<string, OverallocResource[]>();
  for (const r of resources) {
    const id = r.user_id ? `user:${r.user_id}` : r.id;
    remap.set(r.id, id);
    const maxUnits =
      r.max_units != null && r.max_units > 0 ? r.max_units : 1;
    const cap = r.max_overtime_week != null && r.max_overtime_week >= 0 ? r.max_overtime_week : null;
    const prev = folded.get(id);
    if (!prev) {
      folded.set(id, {
        id,
        name: r.name,
        type: r.type ?? "work",
        msp_uid: r.msp_uid ?? null,
        max_units: maxUnits,
        user_id: r.user_id ?? null,
        ...(cap != null ? { max_overtime_week: cap } : {}),
        ...(hasAvailability(r) ? { availability: r.availability } : {}),
      });
      members.set(id, [r]);
    } else {
      members.get(id)!.push(r);
      // One person, the most units any of their projects gives them each day.
      const merged = mergeAvailability(members.get(id)!);
      if (merged) prev.availability = merged;
      prev.max_units = Math.max(prev.max_units ?? 1, maxUnits);
      // One person, one cap: the strictest one set on any project.
      if (cap != null) prev.max_overtime_week = Math.min(prev.max_overtime_week ?? cap, cap);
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
  /** Days where assigned units exceed max units, or overtime goes over the weekly cap. */
  overDays: number;
  /** Why overtime makes it over-allocated ("Overtime cap 10 h/week: 14 h planned"); the worst week. */
  overtimeCap?: string;
};

/** One row per resource, worst first. */
export function resourcePeaks(result: OverallocResult): ResourcePeak[] {
  if (result.overview) return result.overview.peaks.map((p) => ({ ...p }));
  const byRes = new Map<string, ResourcePeak>();
  for (const c of result.cells) {
    const load = c.maxUnits > 0 ? c.units / c.maxUnits : c.units;
    const over = isOverCell(c) ? 1 : 0;
    const prev = byRes.get(c.resourceId);
    if (!prev) {
      byRes.set(c.resourceId, {
        resourceId: c.resourceId,
        name: c.resourceName,
        peak: load,
        maxUnits: c.maxUnits,
        overDays: over,
        ...(c.overtimeCap ? { overtimeCap: c.overtimeCap } : {}),
      });
    } else {
      if (load > prev.peak) {
        prev.peak = load;
        prev.maxUnits = c.maxUnits;
      }
      prev.overDays += over;
      if (c.overtimeCap && !prev.overtimeCap) prev.overtimeCap = c.overtimeCap;
    }
  }
  // The worst week's reason, when several weeks are over the cap.
  const worst = new Map<string, OvertimeWeek>();
  for (const w of result.overtimeWeeks ?? []) {
    const prev = worst.get(w.resourceId);
    if (w.over && (!prev || w.hours > prev.hours)) worst.set(w.resourceId, w);
  }
  for (const [id, w] of worst) {
    const p = byRes.get(id);
    if (p) p.overtimeCap = w.reason;
  }
  return [...byRes.values()].sort(
    (a, b) => b.peak - a.peak || b.overDays - a.overDays || a.name.localeCompare(b.name)
  );
}

/** Monday on or before `day` (days since 1970-01-01, a Thursday). */
export function mondayOf(day: number) {
  return day - ((day + 3) % 7);
}

export type WeekLoad = {
  week: number;
  peak: number;
  overDays: number;
  units: number;
  maxUnits: number;
  /** The week's overtime is over the resource's cap: why. */
  overtimeCap?: string;
};

/** resourceId → (Monday day number → that week's worst day). */
export function weeklyLoad(result: OverallocResult): Map<string, Map<number, WeekLoad>> {
  const out = new Map<string, Map<number, WeekLoad>>();
  if (result.overview) {
    for (const [id, list] of Object.entries(result.overview.weeks)) {
      out.set(id, new Map(list.map((w) => [w.week, { ...w }])));
    }
    return out;
  }
  for (const c of result.cells) {
    const day = Math.floor(Date.parse(`${c.date.slice(0, 10)}T00:00:00Z`) / 86_400_000);
    const week = mondayOf(day);
    const load = c.maxUnits > 0 ? c.units / c.maxUnits : c.units;
    let weeks = out.get(c.resourceId);
    if (!weeks) out.set(c.resourceId, (weeks = new Map()));
    const prev = weeks.get(week);
    const over = isOverCell(c) ? 1 : 0;
    if (!prev) {
      weeks.set(week, {
        week,
        peak: load,
        overDays: over,
        units: c.units,
        maxUnits: c.maxUnits,
        ...(c.overtimeCap ? { overtimeCap: c.overtimeCap } : {}),
      });
    } else {
      if (load > prev.peak) {
        prev.peak = load;
        prev.units = c.units;
        prev.maxUnits = c.maxUnits;
      }
      prev.overDays += over;
      if (c.overtimeCap) prev.overtimeCap = c.overtimeCap;
    }
  }
  return out;
}

/** Resource-days with load, with or without the day cells. */
export function loadCellCount(result: OverallocResult): number {
  return result.overview ? result.overview.cellCount : result.cells.length;
}

/** A loaded resource's name, with or without the day cells. */
export function loadResourceName(result: OverallocResult, resourceId: string): string | undefined {
  if (result.overview) return result.overview.names[resourceId];
  return result.cells.find((c) => c.resourceId === resourceId)?.resourceName;
}

/**
 * A day-cell result as the Gantt receives it (1.48.0): the overview, the
 * task lists and overtime weeks, without the cells. For loads the interval
 * engine does not build (the master Gantt's org-wide load).
 */
export function withoutDayCells(result: OverallocResult): OverallocResult {
  if (result.overview) return result;
  const weeks: Record<string, WeekLoad[]> = {};
  for (const [id, m] of weeklyLoad(result)) weeks[id] = [...m.values()];
  const names: Record<string, string> = {};
  for (const c of result.cells) if (!Object.hasOwn(names, c.resourceId)) names[c.resourceId] = c.resourceName;
  return {
    cells: [],
    over: [],
    ...(result.resourceTasks ? { resourceTasks: result.resourceTasks } : {}),
    ...(result.overtimeWeeks ? { overtimeWeeks: result.overtimeWeeks } : {}),
    overview: { cellCount: result.cells.length, peaks: resourcePeaks(result), weeks, names },
  };
}

/** "300%" — never capped, so a small overload and a severe one look different. */
export function loadPercent(peak: number) {
  return `${Math.round(peak * 100)}%`;
}
