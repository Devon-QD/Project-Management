/**
 * Task usage / Resource usage grid: rows, period columns and cell values.
 *
 * Pure, so it is unit-tested and runs in the browser. Every number comes
 * from the timephased engine (lib/schedule/timephased.ts) with the same
 * calendars, rates and over-allocation rule the server uses, so the grid
 * agrees with the budget, earned value and the load heatmap.
 *
 * Typed-but-unsaved hours (`pending`) are applied as if saved: the
 * assignment's total becomes the days as shown with the typed ones
 * replaced, and hours typed past the finish move it (on screen) to the last
 * typed day. Every assignment on that task gets 0 h on the new days it was
 * not given, so nobody else's days change when the finish moves.
 */
import { rateTableOf } from "@/lib/schedule/availability";
import { overtimeRateOn, standardRateOn, weekStart, type RateRow } from "@/lib/schedule/cost-loading";
import {
  resourceOverallocation,
  workingDayTest,
  workingHoursTest,
  type OverallocCalendars,
  type OverallocTask,
} from "@/lib/schedule/overallocation";
import {
  addDaysIso,
  spreadAssignment,
  splitTypedHours,
  totalAfterEdits,
  type AssignmentSpread,
  type DayHours,
} from "@/lib/schedule/timephased";
import { extendSegmentsTo } from "@/lib/schedule/segments";
import { buildGanttRows, type GanttZoom } from "@/modules/schedule/gantt-model";
import type { UsageData } from "@/modules/schedule/usage-data";
import type { Task } from "@/modules/tasks/store";
import { projectCalendarOf } from "@/lib/schedule/elapsed";

export type UsageMode = "task" | "resource";
export type UsageGrain = "day" | "week" | "month";

/** Typed, unsaved hours: assignment id → date → hours. */
export type UsagePending = ReadonlyMap<string, ReadonlyMap<string, number>>;

export type UsageTask = Pick<
  Task,
  "id" | "title" | "parent_id" | "start_date" | "end_date" | "calendar_id" | "project_id" | "wbs_code"
> &
  Partial<Task>;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const EPS = 1e-9;

const day10 = (v: string | null | undefined) => (v ? v.slice(0, 10) : null);

export function usageGrain(zoom: GanttZoom): UsageGrain {
  return zoom === "day" || zoom === "hours" ? "day" : zoom === "week" ? "week" : "month";
}

/** The column a date falls in at this grain. */
export function grainKey(grain: UsageGrain, iso: string): string {
  if (grain === "day") return iso.slice(0, 10);
  if (grain === "week") return weekStart(iso);
  return iso.slice(0, 7);
}

export type UsageColumn = {
  key: string;
  /** Short header ("Mo 3", "3 Mar", "Mar 27"). */
  label: string;
  /** Long form for tooltips and exports ("Mon 3 Mar 2027", "Week of 3 Mar 2027"). */
  title: string;
  /** Every calendar day in the column, oldest first. */
  days: string[];
};

function longDay(iso: string) {
  const d = new Date(`${iso}T12:00:00Z`);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** Columns covering `from`–`to` at the zoom's grain (weeks start on Monday). */
export function usageColumns(from: string, to: string, zoom: GanttZoom): UsageColumn[] {
  const grain = usageGrain(zoom);
  const start = from.slice(0, 10);
  const end = to.slice(0, 10) < start ? start : to.slice(0, 10);
  const out: UsageColumn[] = [];
  let first = start;
  if (grain === "week") first = weekStart(start);
  if (grain === "month") first = `${start.slice(0, 7)}-01`;
  let cur = first;
  for (let guard = 0; cur <= end && guard < 5000; guard++) {
    const key = grainKey(grain, cur);
    const days: string[] = [];
    let d = cur;
    while (grainKey(grain, d) === key && days.length < 32) {
      days.push(d);
      d = addDaysIso(d, 1);
    }
    const dt = new Date(`${cur}T12:00:00Z`);
    const label =
      grain === "day"
        ? `${WEEKDAYS[dt.getUTCDay()]} ${dt.getUTCDate()}`
        : grain === "week"
          ? `${dt.getUTCDate()} ${MONTHS[dt.getUTCMonth()]}`
          : `${MONTHS[dt.getUTCMonth()]} ${String(dt.getUTCFullYear()).slice(2)}`;
    const title =
      grain === "day"
        ? longDay(cur)
        : grain === "week"
          ? `Week of ${longDay(cur).slice(3)}`
          : `${MONTHS[dt.getUTCMonth()]} ${dt.getUTCFullYear()}`;
    out.push({ key, label, title, days });
    cur = d;
  }
  return out;
}

// ------------------------------------------------------------------ engine

export type AssignmentCalc = {
  id: string;
  taskId: string;
  resourceId: string;
  /** As saved. */
  base: AssignmentSpread;
  /** With unsaved typing applied: what the grid shows. */
  spread: AssignmentSpread;
  /** Total hours as shown (overtime included). */
  work: number;
  cost: number;
  /** Date → cost that day. */
  costByDay: Map<string, number>;
  /** Date → the overtime part of that day's cost. */
  overtimeCostByDay: Map<string, number>;
  /** Planned overtime as shown, and what it costs. */
  overtime: number;
  overtimeCost: number;
  /** Does this resource work on this task on `date`? */
  works: (date: string) => boolean;
  /** Task dates as shown (the finish moves when hours are typed past it). */
  start: string | null;
  finish: string | null;
  /** The finish as saved. */
  savedFinish: string | null;
  typedDays: number;
  /** Unsaved typing for this assignment, zeros on a moved finish included (what Save sends). */
  edits: Map<string, number>;
  /** Days the person typed and has not saved. */
  typing: Set<string>;
};

export type UsageCalc = {
  byAssignment: Map<string, AssignmentCalc>;
  /** `${resourceId}|${date}`: the resource is above its max units that day, or over its overtime cap that week. */
  over: Set<string>;
  /** `${resourceId}|${date}` → why that day's overtime is over-allocated ("Overtime cap 10 h/week: 14 h planned"). */
  overtimeCap: Map<string, string>;
  /** Some assignment plans overtime. */
  anyOvertime: boolean;
  /** Approved timesheet hours by task, then date. */
  actualByTask: Map<string, Map<string, number>>;
  /** Approved timesheet hours matched to an assignment (by the resource's name). */
  actualByAssignment: Map<string, Map<string, number>>;
  /** Tasks whose finish moves when the typing is saved: task id → new finish. */
  finishMoves: Map<string, string>;
  calendars: OverallocCalendars;
  /** What it was worked out from (a `base` must come from the same). */
  source?: { tasks: readonly UsageTask[]; data: UsageData };
};

/** Calendar lookups from the usage payload, same rules as the server's. */
export function usageCalendars(data: Pick<UsageData, "calendars" | "segments">): OverallocCalendars {
  const byId = new Map(data.calendars.map((c) => [c.id, c]));
  const project = projectCalendarOf(data.calendars);
  return {
    // A finish moved on screen grows the last piece, as saving will.
    segments: (task) => extendSegmentsTo(data.segments?.[task.id], task.end_date),
    byId: (id) => byId.get(id)?.calendar ?? null,
    projectDefault: () => project?.calendar ?? null,
    hoursPerDay: (task) =>
      (task.calendar_id ? byId.get(task.calendar_id)?.hours_per_day : undefined) ??
      project?.hours_per_day ??
      null,
  };
}

const taskRef = (t: UsageTask, finish?: string | null): OverallocTask => ({
  id: t.id,
  start_date: day10(t.start_date) ?? day10(t.end_date),
  end_date: finish ?? day10(t.end_date) ?? day10(t.start_date),
  calendar_id: t.calendar_id ?? null,
  project_id: t.project_id,
  // Part-day dates (1.25); a finish moved by typed hours ends with its day.
  ...(t.start_time ? { start_time: t.start_time } : {}),
  ...(t.end_time && (!finish || finish === day10(t.end_date)) ? { end_time: t.end_time } : {}),
});

const norm = (s: string) => s.trim().toLowerCase();

/** `${resourceId}|${date}` → the resource id. */
const resourceOfKey = (key: string) => key.slice(0, key.lastIndexOf("|"));

/**
 * Hours, cost and over-allocation for every work assignment, with the
 * typing in `pending` applied. `base` is the result for the same tasks and
 * data with nothing typed: when given, only the assignments on tasks with
 * typing (or a finish the typing moves) are worked out again, and only
 * their resources' over-allocation; the rest is reused. The result is the
 * same as without it (usage-model.test.ts checks that).
 */
export function computeUsage(input: {
  tasks: readonly UsageTask[];
  data: UsageData;
  pending?: UsagePending;
  base?: UsageCalc | null;
}): UsageCalc {
  const { data } = input;
  const pending: UsagePending = input.pending ?? new Map<string, Map<string, number>>();
  const prior =
    input.base?.source && input.base.source.tasks === input.tasks && input.base.source.data === data && pending.size
      ? input.base
      : null;
  const calendars = prior?.calendars ?? usageCalendars(data);
  const taskById = new Map(input.tasks.map((t) => [t.id, t]));
  const resById = new Map(data.resources.map((r) => [r.id, r]));
  // Rate rows by resource and table (1.40); a table B–E with none uses table A.
  const ratesByRes = new Map<string, RateRow[]>();
  for (const r of data.rates) {
    const key = `${r.resource_id}\u0000${rateTableOf(r.rate_table)}`;
    const list = ratesByRes.get(key) ?? [];
    list.push(r);
    ratesByRes.set(key, list);
  }
  const ratesFor = (resourceId: string, table: string | null | undefined): RateRow[] => {
    const t = rateTableOf(table);
    return (
      (t !== "A" ? ratesByRes.get(`${resourceId}\u0000${t}`) : undefined) ??
      ratesByRes.get(`${resourceId}\u0000A`) ??
      []
    );
  };
  const work = data.assignments.filter((a) => {
    const r = resById.get(a.resource_id);
    return r && r.type === "work" && taskById.has(a.task_id);
  });

  // Where typed hours move a finish.
  const finishMoves = new Map<string, string>();
  for (const a of work) {
    const edits = pending.get(a.id);
    if (!edits) continue;
    const t = taskById.get(a.task_id)!;
    const finish = day10(t.end_date) ?? day10(t.start_date);
    for (const [date, h] of edits) {
      if (h > EPS && finish && date > finish && date > (finishMoves.get(t.id) ?? finish)) {
        finishMoves.set(t.id, date);
      }
    }
  }

  // With a base: the tasks whose assignments change, and their resources.
  const redoTasks = prior ? new Set(finishMoves.keys()) : null;
  if (redoTasks) for (const a of work) if (pending.has(a.id)) redoTasks.add(a.task_id);
  const redoResources = new Set<string>();

  const byAssignment = new Map<string, AssignmentCalc>();
  for (const a of work) {
    if (prior && !redoTasks!.has(a.task_id)) {
      const kept = prior.byAssignment.get(a.id);
      if (kept) {
        byAssignment.set(a.id, kept);
        continue;
      }
    }
    if (prior) redoResources.add(a.resource_id);
    const t = taskById.get(a.task_id)!;
    const res = resById.get(a.resource_id)!;
    const savedFinish = day10(t.end_date) ?? day10(t.start_date);
    const finish = finishMoves.get(t.id) ?? savedFinish;
    const ref = taskRef(t, finish);
    const hoursPerDay = calendars.hoursPerDay?.(ref) ?? null;
    const calRes = { id: res.id, name: res.name, calendar_id: res.calendar_id };
    const works = workingDayTest(ref, calRes, calendars);
    const hoursOn = workingHoursTest(ref, calRes, calendars);
    const stored = {
      units: a.units,
      work_hours: a.work_hours,
      contour: a.contour,
      days: a.days,
      overtime_hours: a.overtime_hours ?? null,
    };
    const pieces = data.segments?.[t.id] ?? null;
    const timesCalendar =
      t.start_time || t.end_time
        ? ((t.calendar_id ? calendars.byId(t.calendar_id) : null) ?? calendars.projectDefault(ref))
        : null;
    const base = spreadAssignment(
      stored,
      {
        start: ref.start_date,
        finish: savedFinish,
        segments: pieces,
        start_time: t.start_time ?? null,
        end_time: t.end_time ?? null,
      },
      { hoursPerDay },
      { works, hoursOn, timesCalendar }
    );
    const edits = new Map<string, number>(pending.get(a.id) ?? []);
    if (finish && savedFinish && finish > savedFinish) {
      // Everyone keeps their days: 0 h on the new days nobody typed.
      for (let d = addDaysIso(savedFinish, 1); d <= finish; d = addDaysIso(d, 1)) {
        if (!edits.has(d) && works(d)) edits.set(d, 0);
      }
    }
    let spread = base;
    if (edits.size) {
      const typed = new Map<string, DayHours>((a.days ?? []).map((d) => [d.date, d]));
      const regular = new Map<string, number>();
      if (base.overtime > EPS) {
        // The row shows overtime too: what was typed is the day's total.
        for (const [date, s] of splitTypedHours(base, edits)) {
          regular.set(date, s.hours);
          typed.set(date, { date, hours: s.hours, overtime_hours: s.overtime || null });
        }
      } else {
        for (const [date, hours] of edits) {
          regular.set(date, hours);
          typed.set(date, { date, hours, overtime_hours: typed.get(date)?.overtime_hours ?? null });
        }
      }
      spread = spreadAssignment(
        { ...stored, work_hours: totalAfterEdits(base, regular), days: [...typed.values()] },
        {
          start: ref.start_date,
          finish,
          segments: extendSegmentsTo(pieces, finish),
          start_time: t.start_time ?? null,
          end_time: ref.end_time ?? null,
        },
        { hoursPerDay },
        { works, hoursOn, timesCalendar }
      );
    }
    const rows = ratesFor(a.resource_id, a.rate_table);
    const costByDay = new Map<string, number>();
    const overtimeCostByDay = new Map<string, number>();
    let cost = 0;
    let overtimeCost = 0;
    for (const d of spread.days) {
      const ot = d.overtime > 0 ? d.overtime * overtimeRateOn(rows, d.date) : 0;
      const c = d.hours * standardRateOn(rows, d.date) + ot;
      if (ot > 0) {
        overtimeCostByDay.set(d.date, ot);
        overtimeCost += ot;
      }
      if (c > 0) {
        costByDay.set(d.date, c);
        cost += c;
      }
    }
    if (spread.undated && rows.length) cost += spread.work * standardRateOn(rows, null);
    byAssignment.set(a.id, {
      id: a.id,
      taskId: a.task_id,
      resourceId: a.resource_id,
      base,
      spread,
      work: spread.work,
      cost,
      costByDay,
      overtimeCostByDay,
      overtime: spread.overtime,
      overtimeCost,
      works,
      start: ref.start_date,
      finish,
      savedFinish,
      typedDays: spread.days.filter((d) => d.edited).length,
      edits,
      typing: new Set(pending.get(a.id)?.keys() ?? []),
    });
  }

  // Over-allocation with the hours as shown. It is per resource, so with a
  // base only the resources whose assignments changed are tallied again.
  const tallied = prior ? work.filter((a) => redoResources.has(a.resource_id)) : work;
  const talliedTasks = prior ? new Set(tallied.map((a) => a.task_id)) : null;
  const result = resourceOverallocation({
    tasks: (talliedTasks ? input.tasks.filter((t) => talliedTasks.has(t.id)) : input.tasks).map((t) =>
      taskRef(t, finishMoves.get(t.id))
    ),
    resources: (prior ? data.resources.filter((r) => redoResources.has(r.id)) : data.resources).map((r) => ({
      id: r.id,
      name: r.name,
      type: r.type,
      msp_uid: r.msp_uid ?? null,
      max_units: r.max_units,
      calendar_id: r.calendar_id,
      max_overtime_week: r.max_overtime_week ?? null,
      ...(r.availability?.length ? { availability: r.availability } : {}),
    })),
    assignments: tallied.map((a) => {
      const c = byAssignment.get(a.id)!;
      return c.edits.size
        ? {
            task_id: a.task_id,
            resource_id: a.resource_id,
            units: a.units,
            contour: a.contour,
            work_hours: c.spread.work,
            overtime_hours: a.overtime_hours ?? null,
            days: c.spread.days.filter((d) => d.edited).map((d) => ({ date: d.date, hours: d.hours, overtime_hours: d.overtime })),
          }
        : { ...a, days: a.days };
    }),
    calendars,
  });
  const over = new Set(prior ? [...prior.over].filter((k) => !redoResources.has(resourceOfKey(k))) : []);
  const overtimeCap = new Map<string, string>(
    prior ? [...prior.overtimeCap].filter(([k]) => !redoResources.has(resourceOfKey(k))) : []
  );
  for (const c of result.over) over.add(`${c.resourceId}|${c.date}`);
  for (const c of result.over) if (c.overtimeCap) overtimeCap.set(`${c.resourceId}|${c.date}`, c.overtimeCap);
  const anyOvertime = [...byAssignment.values()].some((c) => c.overtime > EPS);
  if (prior) {
    // Timesheet actuals don't depend on typing.
    return {
      byAssignment,
      over,
      overtimeCap,
      anyOvertime,
      actualByTask: prior.actualByTask,
      actualByAssignment: prior.actualByAssignment,
      finishMoves,
      calendars,
      source: prior.source,
    };
  }

  // Actuals: approved timesheet hours by task; matched to a resource by name.
  const actualByTask = new Map<string, Map<string, number>>();
  const actualByAssignment = new Map<string, Map<string, number>>();
  const byTaskAndName = new Map<string, string>();
  for (const a of work) {
    const r = resById.get(a.resource_id)!;
    byTaskAndName.set(`${a.task_id}|${norm(r.name)}`, a.id);
  }
  for (const e of data.actuals) {
    const h = (e.hours || 0) + (e.overtime_hours || 0);
    if (!(h > 0)) continue;
    const m = actualByTask.get(e.task_id) ?? new Map<string, number>();
    m.set(e.date, (m.get(e.date) ?? 0) + h);
    actualByTask.set(e.task_id, m);
    const aid = byTaskAndName.get(`${e.task_id}|${norm(e.name)}`);
    if (aid) {
      const am = actualByAssignment.get(aid) ?? new Map<string, number>();
      am.set(e.date, (am.get(e.date) ?? 0) + h);
      actualByAssignment.set(aid, am);
    }
  }

  return {
    byAssignment,
    over,
    overtimeCap,
    anyOvertime,
    actualByTask,
    actualByAssignment,
    finishMoves,
    calendars,
    source: { tasks: input.tasks, data },
  };
}

// -------------------------------------------------------------------- rows

export type UsageRow = {
  /**
   * Unique: t:<task>, a:<assignment>, o:<assignment> (task mode),
   * r:<resource>, ra:<assignment>, ro:<assignment> (resource mode).
   */
  id: string;
  /** "overtime": an assignment's planned overtime (Project's Ovt. Work row). */
  kind: "task" | "assignment" | "resource" | "overtime";
  label: string;
  depth: number;
  summary: boolean;
  taskId: string | null;
  resourceId: string | null;
  assignmentId: string | null;
  /** Assignments whose hours this row adds up. */
  contributors: string[];
  /** Tasks whose actual hours this row adds up. */
  actualTasks: string[];
};

/** The Overtime row under an assignment row. */
function overtimeRow(of: UsageRow): UsageRow {
  return {
    id: `${of.id.startsWith("ra:") ? "ro" : "o"}:${of.assignmentId}`,
    kind: "overtime",
    label: "Overtime",
    depth: of.depth + 1,
    summary: false,
    taskId: of.taskId,
    resourceId: of.resourceId,
    assignmentId: of.assignmentId,
    contributors: of.contributors,
    actualTasks: [],
  };
}

export function usageRows(input: {
  mode: UsageMode;
  tasks: readonly UsageTask[];
  data: UsageData;
  /** Task mode: hide tasks with no resources below them. */
  onlyWithResources?: boolean;
  /** An Overtime row under every assignment. */
  overtime?: boolean;
}): UsageRow[] {
  const rows = baseUsageRows(input);
  if (!input.overtime) return rows;
  return rows.flatMap((r) => (r.kind === "assignment" ? [r, overtimeRow(r)] : [r]));
}

function baseUsageRows(input: {
  mode: UsageMode;
  tasks: readonly UsageTask[];
  data: UsageData;
  onlyWithResources?: boolean;
}): UsageRow[] {
  const { data } = input;
  const resById = new Map(data.resources.map((r) => [r.id, r]));
  const taskById = new Map(input.tasks.map((t) => [t.id, t]));
  const work = data.assignments.filter((a) => resById.get(a.resource_id)?.type === "work" && taskById.has(a.task_id));
  const byTask = new Map<string, typeof work>();
  for (const a of work) {
    const list = byTask.get(a.task_id) ?? [];
    list.push(a);
    byTask.set(a.task_id, list);
  }
  const nameOf = (id: string) => resById.get(id)?.name ?? "Resource";

  if (input.mode === "resource") {
    const rows: UsageRow[] = [];
    const resources = data.resources
      .filter((r) => r.type === "work")
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    for (const r of resources) {
      const mine = work
        .filter((a) => a.resource_id === r.id)
        .sort((a, b) => {
          const ta = taskById.get(a.task_id)!;
          const tb = taskById.get(b.task_id)!;
          return (ta.start_date ?? "").localeCompare(tb.start_date ?? "") || ta.title.localeCompare(tb.title);
        });
      rows.push({
        id: `r:${r.id}`,
        kind: "resource",
        label: r.name,
        depth: 0,
        summary: true,
        taskId: null,
        resourceId: r.id,
        assignmentId: null,
        contributors: mine.map((a) => a.id),
        actualTasks: [],
      });
      for (const a of mine) {
        rows.push({
          id: `ra:${a.id}`,
          kind: "assignment",
          label: taskById.get(a.task_id)!.title || "Untitled task",
          depth: 1,
          summary: false,
          taskId: a.task_id,
          resourceId: r.id,
          assignmentId: a.id,
          contributors: [a.id],
          actualTasks: [],
        });
      }
    }
    return rows;
  }

  const gantt = buildGanttRows(input.tasks as Task[], new Set());
  // Contributors of each task: its own assignments and its subtasks'.
  const childrenOf = new Map<string, string[]>();
  for (const g of gantt) {
    const p = g.task.parent_id;
    if (p && taskById.has(p)) {
      const list = childrenOf.get(p) ?? [];
      list.push(g.task.id);
      childrenOf.set(p, list);
    }
  }
  const subtree = new Map<string, { assignments: string[]; tasks: string[] }>();
  const collect = (id: string, guard = 0): { assignments: string[]; tasks: string[] } => {
    const hit = subtree.get(id);
    if (hit) return hit;
    const out = { assignments: (byTask.get(id) ?? []).map((a) => a.id), tasks: [id] };
    if (guard < 200) {
      for (const c of childrenOf.get(id) ?? []) {
        const sub = collect(c, guard + 1);
        out.assignments.push(...sub.assignments);
        out.tasks.push(...sub.tasks);
      }
    }
    subtree.set(id, out);
    return out;
  };
  const rows: UsageRow[] = [];
  for (const g of gantt) {
    const t = g.task;
    const sub = collect(t.id);
    if (input.onlyWithResources && !sub.assignments.length) continue;
    rows.push({
      id: `t:${t.id}`,
      kind: "task",
      label: t.title || "Untitled task",
      depth: g.depth,
      summary: g.hasChildren,
      taskId: t.id,
      resourceId: null,
      assignmentId: null,
      contributors: sub.assignments,
      actualTasks: sub.tasks,
    });
    for (const a of byTask.get(t.id) ?? []) {
      rows.push({
        id: `a:${a.id}`,
        kind: "assignment",
        label: nameOf(a.resource_id),
        depth: g.depth + 1,
        summary: false,
        taskId: t.id,
        resourceId: a.resource_id,
        assignmentId: a.id,
        contributors: [a.id],
        actualTasks: [],
      });
    }
  }
  return rows;
}

// ------------------------------------------------------------------- cells

export type UsageCell = {
  /** Planned hours (overtime included). */
  hours: number;
  cost: number;
  /** Approved timesheet hours before the status date; null when there are none. */
  actual: number | null;
  /** The resource is above its max units (or its overtime cap) on a day in this cell. */
  over: boolean;
  /** Overtime rows: why the overtime is over-allocated. */
  overReason?: string;
  /** Holds a typed day (saved). */
  typed: boolean;
  /** Holds unsaved typing. */
  pending: boolean;
};

type Agg = UsageCell;

const empty = (): Agg => ({ hours: 0, cost: 0, actual: null, over: false, typed: false, pending: false });

function add(into: Agg, from: Agg) {
  into.hours += from.hours;
  into.cost += from.cost;
  if (from.actual != null) into.actual = (into.actual ?? 0) + from.actual;
  into.over ||= from.over;
  into.typed ||= from.typed;
  into.pending ||= from.pending;
}

/**
 * Cell values for rows × columns, computed once per assignment per grain
 * and summed per row on demand (a summary row adds its subtree's cells).
 */
export class UsageCells {
  private readonly byAssignment = new Map<string, Map<string, Agg>>();
  private readonly byTaskActual = new Map<string, Map<string, number>>();
  private readonly byRow = new Map<string, Map<string, Agg>>();

  constructor(
    private readonly calc: UsageCalc,
    private readonly grain: UsageGrain
  ) {}

  private readonly byOvertime = new Map<string, Map<string, Agg>>();

  /** An assignment's planned overtime by column (its Overtime row). */
  private overtimeCells(id: string): Map<string, Agg> {
    let hit = this.byOvertime.get(id);
    if (hit) return hit;
    hit = new Map();
    const c = this.calc.byAssignment.get(id);
    if (c) {
      for (const d of c.spread.days) {
        if (!(d.overtime > EPS)) continue;
        const k = grainKey(this.grain, d.date);
        const cell = hit.get(k) ?? empty();
        cell.hours += d.overtime;
        cell.cost += c.overtimeCostByDay.get(d.date) ?? 0;
        const reason = this.calc.overtimeCap.get(`${c.resourceId}|${d.date}`);
        if (reason) {
          cell.over = true;
          cell.overReason = reason;
        }
        hit.set(k, cell);
      }
    }
    this.byOvertime.set(id, hit);
    return hit;
  }

  private assignmentCells(id: string): Map<string, Agg> {
    let hit = this.byAssignment.get(id);
    if (hit) return hit;
    hit = new Map();
    const c = this.calc.byAssignment.get(id);
    if (c) {
      for (const d of c.spread.days) {
        const k = grainKey(this.grain, d.date);
        const cell = hit.get(k) ?? empty();
        const h = d.hours + d.overtime;
        cell.hours += h;
        cell.cost += c.costByDay.get(d.date) ?? 0;
        if (h > EPS && this.calc.over.has(`${c.resourceId}|${d.date}`)) cell.over = true;
        if (d.edited) cell.typed = true;
        if (c.typing.has(d.date)) cell.pending = true;
        hit.set(k, cell);
      }
      for (const [date, h] of this.calc.actualByAssignment.get(id) ?? []) {
        const k = grainKey(this.grain, date);
        const cell = hit.get(k) ?? empty();
        cell.actual = (cell.actual ?? 0) + h;
        hit.set(k, cell);
      }
    }
    this.byAssignment.set(id, hit);
    return hit;
  }

  private taskActual(taskId: string): Map<string, number> {
    let hit = this.byTaskActual.get(taskId);
    if (hit) return hit;
    hit = new Map();
    for (const [date, h] of this.calc.actualByTask.get(taskId) ?? []) {
      const k = grainKey(this.grain, date);
      hit.set(k, (hit.get(k) ?? 0) + h);
    }
    this.byTaskActual.set(taskId, hit);
    return hit;
  }

  /** All of a row's cells by column key. */
  row(row: UsageRow): Map<string, Agg> {
    let hit = this.byRow.get(row.id);
    if (hit) return hit;
    if (row.kind === "assignment") {
      hit = this.assignmentCells(row.assignmentId!);
    } else if (row.kind === "overtime") {
      hit = this.overtimeCells(row.assignmentId!);
    } else {
      hit = new Map();
      for (const id of row.contributors) {
        for (const [k, cell] of this.assignmentCells(id)) {
          const into = hit.get(k) ?? empty();
          add(into, { ...cell, actual: row.kind === "resource" ? cell.actual : null });
          hit.set(k, into);
        }
      }
      for (const t of row.actualTasks) {
        for (const [k, h] of this.taskActual(t)) {
          const into = hit.get(k) ?? empty();
          into.actual = (into.actual ?? 0) + h;
          hit.set(k, into);
        }
      }
    }
    this.byRow.set(row.id, hit);
    return hit;
  }

  cell(row: UsageRow, colKey: string): UsageCell {
    return this.row(row).get(colKey) ?? empty();
  }

  /** The row's total planned hours and cost. */
  totals(row: UsageRow): { hours: number; cost: number } {
    if (row.kind === "overtime") {
      const c = this.calc.byAssignment.get(row.assignmentId ?? "");
      return { hours: c?.overtime ?? 0, cost: c?.overtimeCost ?? 0 };
    }
    let hours = 0;
    let cost = 0;
    for (const id of row.contributors) {
      const c = this.calc.byAssignment.get(id);
      if (!c) continue;
      hours += c.work;
      cost += c.cost;
    }
    return { hours, cost };
  }
}

/**
 * The date range the grid needs: every assignment's days, typed days and
 * actuals. Null when nothing is dated.
 */
export function usageRange(calc: UsageCalc): { from: string; to: string } | null {
  let from: string | null = null;
  let to: string | null = null;
  const see = (d: string | null | undefined) => {
    if (!d) return;
    if (!from || d < from) from = d;
    if (!to || d > to) to = d;
  };
  for (const c of calc.byAssignment.values()) {
    see(c.start);
    see(c.finish);
    for (const d of c.spread.days) see(d.date);
  }
  for (const m of calc.actualByTask.values()) for (const d of m.keys()) see(d);
  return from && to ? { from, to } : null;
}
