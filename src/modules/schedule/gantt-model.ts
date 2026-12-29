import { dayRanges, parseHm, shortDays, type TimedWorkCalendar } from "@/lib/schedule/working-time";
import {
  countWorkingDays,
  isWorkingDay,
  type WorkCalendar,
} from "@/lib/working-days";
import { IN_PROGRESS_CREDIT, stepsProgress } from "@/modules/procurement/packages/progress";
import type { Task, TaskPriority, TaskStatus } from "@/modules/tasks/store";

export type GanttZoom = "hours" | "day" | "week" | "month" | "quarter";

/** Pixels per calendar day at each zoom level. */
export const ZOOM_DAY_PX: Record<GanttZoom, number> = {
  /** Part-day scheduling (1.25): 16 px an hour, shifts shaded. */
  hours: 384,
  day: 34,
  week: 14,
  month: 4.5,
  /** Roadmap “Gantt · Quarter” hint — coarser than month. */
  quarter: 1.6,
};

const DAY_MS = 86_400_000;

/** ISO date (YYYY-MM-DD) → integer UTC day number. */
export function isoToDay(iso: string | Date): number {
  const s = iso instanceof Date ? iso.toISOString() : String(iso);
  return Math.floor(Date.parse(`${s.slice(0, 10)}T00:00:00Z`) / DAY_MS);
}

export function dayToIso(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

export function dayToDate(day: number): Date {
  return new Date(day * DAY_MS);
}

export type Span = { start: number; end: number };

export type RolledTask = {
  task: Task;
  /** Inclusive day span; parents roll up children. Null when undated. */
  span: Span | null;
  /** Parents: duration-weighted child progress. Leaves: own progress. */
  progress: number;
  /**
   * A manual summary (schedule_mode "manual", 1.23) keeps its own dates in
   * `span`; this is where its tasks actually run, drawn as a thin roll-up bar.
   */
  rollup?: Span | null;
};

export type GanttRow = RolledTask & {
  depth: number;
  hasChildren: boolean;
  collapsed: boolean;
  milestone: boolean;
  /** Ancestor ids (root first) — used for WBS numbering / collapse. */
  wbs: string;
};

function ownSpan(t: Task): Span | null {
  const s = t.start_date ?? t.end_date;
  const e = t.end_date ?? t.start_date;
  if (!s || !e) return null;
  const a = isoToDay(s);
  const b = isoToDay(e);
  return { start: Math.min(a, b), end: Math.max(a, b) };
}

function clampPct(n: number) {
  if (!Number.isFinite(n)) return 0;
  return Math.min(100, Math.max(0, Math.round(n)));
}

/**
 * Roll children up into parents: span = min/max of the tasks under them (their
 * own stored dates only when none of those has dates; `withSummaryDates` is
 * the same rule for lists), leaving inactive tasks out unless that is all,
 * progress = duration-weighted mean of descendants (parents with children).
 * A dated manual summary keeps its own span; its children's go in `rollup`.
 */
export function rollupTasks(tasks: Task[]): Map<string, RolledTask> {
  const ids = new Set(tasks.map((t) => t.id));
  const children = new Map<string, Task[]>();
  for (const t of tasks) {
    if (t.parent_id && ids.has(t.parent_id)) {
      const list = children.get(t.parent_id) ?? [];
      list.push(t);
      children.set(t.parent_id, list);
    }
  }
  const out = new Map<string, RolledTask>();
  const visiting = new Set<string>();

  function visit(t: Task): RolledTask {
    const done = out.get(t.id);
    if (done) return done;
    if (visiting.has(t.id)) {
      return { task: t, span: ownSpan(t), progress: clampPct(t.progress) };
    }
    visiting.add(t.id);
    const kids = children.get(t.id) ?? [];
    let span = ownSpan(t);
    let progress = clampPct(t.progress);
    const own = span;
    let kidSpan: Span | null = null;
    let inactiveSpan: Span | null = null;
    const widen = (a: Span | null, b: Span): Span =>
      a ? { start: Math.min(a.start, b.start), end: Math.max(a.end, b.end) } : { ...b };
    if (kids.length) {
      let weight = 0;
      let acc = 0;
      let actionable = 0;
      for (const k of kids) {
        const r = visit(k);
        if (r.span) {
          if (k.inactive) inactiveSpan = widen(inactiveSpan, r.span);
          else kidSpan = widen(kidSpan, r.span);
        }
        if (k.status === "na") continue;
        actionable += 1;
        const w = r.span ? r.span.end - r.span.start + 1 : 1;
        weight += w;
        acc += w * r.progress;
      }
      kidSpan ??= inactiveSpan;
      span = kidSpan ?? span;
      progress =
        actionable === 0
          ? 100
          : clampPct(weight ? acc / weight : progress);
    }
    const manual = kids.length > 0 && t.schedule_mode === "manual" && own != null;
    const rolled: RolledTask = manual
      ? { task: t, span: own, progress, rollup: kidSpan }
      : { task: t, span, progress };
    out.set(t.id, rolled);
    visiting.delete(t.id);
    return rolled;
  }

  for (const t of tasks) visit(t);
  return out;
}


/** Numeric WBS compare so 1.2 sits before 1.10, matching MS Project outline. */
export function compareWbs(a: string, b: string): number {
  const as = a.split(".");
  const bs = b.split(".");
  const n = Math.max(as.length, bs.length);
  for (let i = 0; i < n; i++) {
    const av = as[i];
    const bv = bs[i];
    if (av == null) return -1;
    if (bv == null) return 1;
    const an = Number(av);
    const bn = Number(bv);
    if (Number.isFinite(an) && Number.isFinite(bn)) {
      if (an !== bn) return an - bn;
      continue;
    }
    const s = av.localeCompare(bv, undefined, { numeric: true });
    if (s) return s;
  }
  return 0;
}

export function wbsLevel(wbs: string): number {
  return wbs.split(".").filter((p) => p.length > 0).length;
}

function compareSiblings(a: Task, b: Task): number {
  const wa = a.wbs_code?.trim() ?? "";
  const wb = b.wbs_code?.trim() ?? "";
  if (wa && wb) return compareWbs(wa, wb);
  return 0;
}

/** Depth-first WBS rows; children of collapsed parents are hidden. */
export function buildGanttRows(
  tasks: Task[],
  collapsed: ReadonlySet<string>,
  /**
   * Optional sort among siblings (a custom field sort). The outline stays,
   * and computed WBS numbers keep their outline order.
   */
  order?: (a: Task, b: Task) => number
): GanttRow[] {
  const live = tasks.filter((t) => !t.deleted_at);
  const rolled = rollupTasks(live);
  const ids = new Set(live.map((t) => t.id));
  const byParent = new Map<string | null, Task[]>();
  for (const t of live) {
    const key = t.parent_id && ids.has(t.parent_id) ? t.parent_id : null;
    const list = byParent.get(key) ?? [];
    list.push(t);
    byParent.set(key, list);
  }
  for (const list of byParent.values()) {
    list.sort(compareSiblings);
  }
  const outlineIndex = new Map<string, number>();
  if (order) {
    for (const list of byParent.values()) {
      list.forEach((t, i) => outlineIndex.set(t.id, i));
      list.sort((a, b) => order(a, b) || outlineIndex.get(a.id)! - outlineIndex.get(b.id)!);
    }
  }

  const rows: GanttRow[] = [];
  const seen = new Set<string>();
  function walk(parentId: string | null, depth: number, prefix: string) {
    const kids = byParent.get(parentId) ?? [];
    kids.forEach((t, i) => {
      if (seen.has(t.id)) return;
      seen.add(t.id);
      const r = rolled.get(t.id)!;
      const hasChildren = (byParent.get(t.id) ?? []).length > 0;
      const isCollapsed = hasChildren && collapsed.has(t.id);
      const pos = order ? outlineIndex.get(t.id)! : i;
      const computed = prefix ? `${prefix}.${pos + 1}` : `${pos + 1}`;
      const wbs = t.wbs_code?.trim() || computed;
      rows.push({
        ...r,
        depth,
        hasChildren,
        collapsed: isCollapsed,
        // Only what is marked as a milestone: a one-day task is a day's work
        // and gets a bar, as in Project (1.57).
        milestone: Boolean(t.milestone),
        wbs,
      });
      if (!isCollapsed) walk(t.id, depth + 1, computed);
    });
  }
  walk(null, 0, "");
  return rows;
}

/** Collapse WBS level 2+ summaries so 1.1 / 1.2 headings stay visible. */
export function defaultCollapsedParentIds(tasks: Task[]): string[] {
  return buildGanttRows(tasks, new Set())
    .filter((r) => r.hasChildren && wbsLevel(r.wbs) >= 2)
    .map((r) => r.task.id);
}

/** Group row id for a member project on a master Gantt. */
export function masterProjectGroupId(projectId: string) {
  return `project:${projectId}`;
}

/** Optional member filter: WBS 1.2 keeps 1.2 and 1.2.*, not 1.20. */
export function filterTasksByWbsPrefix(
  tasks: Task[],
  prefix?: string | null
): Task[] {
  const p = prefix?.trim();
  if (!p) return tasks;
  return tasks.filter((t) => {
    const w = (t.wbs_code ?? "").trim();
    return w === p || w.startsWith(`${p}.`);
  });
}

/**
 * Per-project WBS rows for a master Gantt. Group order is membership order,
 * never start-date across projects. Collapsed project groups emit no rows.
 */
export function buildMasterGanttTaskRows(
  groups: { projectId: string }[],
  tasks: Task[],
  collapsed: ReadonlySet<string>
): { projectId: string; groupId: string; rows: GanttRow[] }[] {
  return groups.map((g) => {
    const groupId = masterProjectGroupId(g.projectId);
    const projectTasks = tasks.filter((t) => t.project_id === g.projectId);
    return {
      projectId: g.projectId,
      groupId,
      rows: collapsed.has(groupId)
        ? []
        : buildGanttRows(projectTasks, collapsed),
    };
  });
}

/** True when current start or finish differs from the stored baseline. */
export function baselineDatesMoved(
  task: Pick<Task, "start_date" | "end_date">,
  base:
    | { start_date: string | null; end_date: string | null }
    | undefined
    | null
): boolean {
  if (!base) return false;
  if (
    base.start_date &&
    task.start_date &&
    base.start_date !== task.start_date
  ) {
    return true;
  }
  if (base.end_date && task.end_date && base.end_date !== task.end_date) {
    return true;
  }
  return false;
}

/** Ids of every task that has at least one child (for expand/collapse all). */
export function parentIds(tasks: Task[]): string[] {
  const ids = new Set(tasks.map((t) => t.id));
  return [
    ...new Set(
      tasks
        .map((t) => t.parent_id)
        .filter((p): p is string => !!p && ids.has(p))
    ),
  ];
}

/** Timeline range padded and aligned to the zoom's natural unit. */
export function timelineRange(
  spans: (Span | null)[],
  today: number,
  zoom: GanttZoom
): Span {
  const real = spans.filter((s): s is Span => !!s);
  let start = real.length ? Math.min(...real.map((s) => s.start)) : today;
  let end = real.length ? Math.max(...real.map((s) => s.end)) : today;
  start = Math.min(start, today);
  end = Math.max(end, today);
  const pad =
    zoom === "hours" ? 1 : zoom === "day" ? 3 : zoom === "week" ? 7 : zoom === "month" ? 14 : 30;
  start -= pad;
  end += pad;
  if (zoom === "week") {
    // Monday-aligned (UTC day 0 = Thursday 1970-01-01).
    const dow = (dayToDate(start).getUTCDay() + 6) % 7;
    start -= dow;
    const endDow = (dayToDate(end).getUTCDay() + 6) % 7;
    end += 6 - endDow;
  } else if (zoom === "month") {
    const s = dayToDate(start);
    start = isoToDay(
      `${s.getUTCFullYear()}-${String(s.getUTCMonth() + 1).padStart(2, "0")}-01`
    );
    const e = dayToDate(end);
    const next = Date.UTC(e.getUTCFullYear(), e.getUTCMonth() + 1, 1);
    end = Math.floor(next / DAY_MS) - 1;
  } else if (zoom === "quarter") {
    const s = dayToDate(start);
    const sq = Math.floor(s.getUTCMonth() / 3) * 3;
    start = isoToDay(
      `${s.getUTCFullYear()}-${String(sq + 1).padStart(2, "0")}-01`
    );
    const e = dayToDate(end);
    const eq = Math.floor(e.getUTCMonth() / 3) * 3 + 2;
    const next = Date.UTC(e.getUTCFullYear(), eq + 1, 1);
    end = Math.floor(next / DAY_MS) - 1;
  }
  const minDays =
    zoom === "hours" ? 7 : zoom === "day" ? 28 : zoom === "week" ? 70 : zoom === "month" ? 180 : 370;
  if (end - start + 1 < minDays) end = start + minDays - 1;
  return { start, end };
}

export type ScaleCell = {
  key: string;
  label: string;
  start: number;
  days: number;
  weekend?: boolean;
  today?: boolean;
  /**
   * Day zoom: hours on a working day shorter than the calendar's hours per
   * day (a half-day Friday), from its working times. Absent on full days and
   * on calendars without working times.
   */
  shortHours?: number;
};

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function groupBy(
  range: Span,
  keyOf: (d: Date, day: number) => string,
  labelOf: (d: Date, day: number) => string
): ScaleCell[] {
  const cells: ScaleCell[] = [];
  for (let day = range.start; day <= range.end; day++) {
    const d = dayToDate(day);
    const key = keyOf(d, day);
    const last = cells[cells.length - 1];
    if (last && last.key === key) last.days += 1;
    else cells.push({ key, label: labelOf(d, day), start: day, days: 1 });
  }
  return cells;
}

function mondayOf(day: number) {
  return day - ((dayToDate(day).getUTCDay() + 6) % 7);
}

/** Two-tier header: top groups (month / year), bottom units (day / week / month). */
export function buildScale(
  range: Span,
  zoom: GanttZoom,
  today: number,
  calendar?: WorkCalendar | null
) {
  const monthKey = (d: Date) => `${d.getUTCFullYear()}-${d.getUTCMonth()}`;
  if (zoom === "hours") return hourScale(range, today, calendar);
  if (zoom === "day") {
    const top = groupBy(
      range,
      monthKey,
      (d) => `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
    );
    const bottom: ScaleCell[] = [];
    const short = shortWorkingDays(range, calendar);
    for (let day = range.start; day <= range.end; day++) {
      const d = dayToDate(day);
      const hours = short.get(day);
      bottom.push({
        key: String(day),
        label: String(d.getUTCDate()),
        start: day,
        days: 1,
        weekend: !isWorkingDay(dayToIso(day), calendar),
        today: day === today,
        ...(hours != null ? { shortHours: hours } : {}),
      });
    }
    return { top, bottom };
  }
  if (zoom === "week") {
    const top = groupBy(
      range,
      monthKey,
      (d) => `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
    );
    const bottom = groupBy(
      range,
      (_d, day) => String(mondayOf(day)),
      (_d, day) => {
        const m = dayToDate(mondayOf(day));
        return `${m.getUTCDate()} ${MONTHS[m.getUTCMonth()]}`;
      }
    ).map((c) => ({
      ...c,
      today: today >= c.start && today < c.start + c.days,
    }));
    return { top, bottom };
  }
  if (zoom === "quarter") {
    const quarterKey = (d: Date) =>
      `${d.getUTCFullYear()}-Q${Math.floor(d.getUTCMonth() / 3) + 1}`;
    const top = groupBy(
      range,
      (d) => String(d.getUTCFullYear()),
      (d) => String(d.getUTCFullYear())
    );
    const bottom = groupBy(range, quarterKey, (d) => {
      const q = Math.floor(d.getUTCMonth() / 3) + 1;
      return `Q${q}`;
    }).map((c) => ({
      ...c,
      today: today >= c.start && today < c.start + c.days,
    }));
    return { top, bottom };
  }
  const top = groupBy(
    range,
    (d) => String(d.getUTCFullYear()),
    (d) => String(d.getUTCFullYear())
  );
  const bottom = groupBy(range, monthKey, (d) => MONTHS[d.getUTCMonth()]!).map(
    (c) => ({ ...c, today: today >= c.start && today < c.start + c.days })
  );
  return { top, bottom };
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const HOUR = 1 / 24;

/** Worked minutes of each day as [from, to) pieces (standard day when the calendar has no times). */
function workPieces(calendar: WorkCalendar | null | undefined, iso: string): { from: number; to: number }[] {
  return dayRanges(calendar as TimedWorkCalendar | null | undefined, iso)
    .map((r) => ({ from: parseHm(r.from) ?? 0, to: parseHm(r.to) ?? 0 }))
    .filter((p) => p.to > p.from)
    .sort((a, b) => a.from - b.from);
}

/**
 * Hours zoom (1.25): days on top ("Mon 1 Mar"), hours below ("08"). An
 * hour with no working time in it is shaded like a weekend.
 */
function hourScale(range: Span, today: number, calendar?: WorkCalendar | null) {
  const top: ScaleCell[] = [];
  const bottom: ScaleCell[] = [];
  for (let day = range.start; day <= range.end; day++) {
    const d = dayToDate(day);
    const iso = dayToIso(day);
    top.push({
      key: String(day),
      label: `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`,
      start: day,
      days: 1,
      weekend: !isWorkingDay(iso, calendar),
      today: day === today,
    });
    const pieces = workPieces(calendar, iso);
    for (let h = 0; h < 24; h++) {
      const worked = pieces.some((p) => p.from < (h + 1) * 60 && p.to > h * 60);
      bottom.push({
        key: `${day}:${h}`,
        label: String(h).padStart(2, "0"),
        start: day + h * HOUR,
        days: HOUR,
        weekend: !worked,
      });
    }
  }
  return { top, bottom };
}

/**
 * Hours zoom (1.25): the off-shift parts of working days (before the day
 * starts, breaks, after it ends) as [start, start + days) in day units.
 * Whole days off are left to `nonWorkingDays`.
 */
export function offShiftBands(range: Span, calendar?: WorkCalendar | null): { start: number; days: number }[] {
  const out: { start: number; days: number }[] = [];
  for (let day = range.start; day <= range.end; day++) {
    const pieces = workPieces(calendar, dayToIso(day));
    if (!pieces.length) continue;
    let at = 0;
    for (const p of pieces) {
      if (p.from > at) out.push({ start: day + at / 1440, days: (p.from - at) / 1440 });
      at = Math.max(at, p.to);
    }
    if (at < 1440) out.push({ start: day + at / 1440, days: (1440 - at) / 1440 });
  }
  return out;
}

/**
 * Working days in range shorter than the calendar's hours per day (day
 * number → hours), from its working times (release H). Empty for a
 * calendar without working times.
 */
export function shortWorkingDays(range: Span, calendar?: WorkCalendar | null): Map<number, number> {
  const out = new Map<number, number>();
  if (!calendar || !(calendar as { times?: unknown }).times) return out;
  const days: string[] = [];
  for (let day = range.start; day <= range.end && days.length < 4000; day++) days.push(dayToIso(day));
  for (const [iso, hours] of shortDays(calendar, days)) out.set(isoToDay(iso), hours);
  return out;
}

/** Non-working days in range (project calendar, else weekends + TT holidays). */
export function nonWorkingDays(range: Span, calendar?: WorkCalendar | null): number[] {
  const out: number[] = [];
  for (let day = range.start; day <= range.end; day++) {
    if (!isWorkingDay(dayToIso(day), calendar)) out.push(day);
  }
  return out;
}

export function spanStats(span: Span | null, calendar?: WorkCalendar | null) {
  if (!span) return { calendarDays: 0, workingDays: 0 };
  return {
    calendarDays: span.end - span.start + 1,
    workingDays: countWorkingDays(dayToIso(span.start), dayToIso(span.end), calendar),
  };
}

export type BarTone =
  | "done"
  | "blocked"
  | "overdue"
  | "active"
  | "todo"
  | "cancelled"
  | "na"
  | "inactive";

export function barTone(
  status: TaskStatus,
  span: Span | null,
  progress: number,
  today: number,
  /** Project's Active = No (1.45): drawn hollow, never overdue. */
  inactive?: boolean | null
): BarTone {
  if (status === "na") return "na";
  if (status === "cancelled") return "cancelled";
  if (inactive) return "inactive";
  if (status === "done" || progress >= 100) return "done";
  if (status === "blocked") return "blocked";
  if (span && span.end < today) return "overdue";
  if (status === "in_progress") return "active";
  return "todo";
}

export const STATUS_LABEL: Record<TaskStatus, string> = {
  todo: "To do",
  in_progress: "In progress",
  blocked: "Blocked",
  done: "Done",
  cancelled: "Cancelled",
  na: "N/A",
};

export const PRIORITY_LABEL: Record<TaskPriority, string> = {
  low: "Low",
  medium: "Med",
  high: "High",
  critical: "Crit",
};

export function initials(name: string | null) {
  if (!name) return "";
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");
}

export function formatDay(day: number) {
  const d = dayToDate(day);
  return `${String(d.getUTCDate()).padStart(2, "0")} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export type PhaseStepLike = {
  phase_id: string;
  status: "not_started" | "in_progress" | "done" | "na";
  planned_start: string | null;
  planned_end: string | null;
};

export type GanttPhase = {
  id: string;
  name: string;
  start: string | null;
  end: string | null;
  pct: number;
  status: "not_started" | "in_progress" | "done";
  steps: number;
  /** Steps that count (not N/A), and how many are earned (in progress = half). */
  counted: number;
  earned: number;
};

/** A–H phase spans, with the progress Procurement shows (N/A steps don't count). */
export function packagePhases(
  steps: PhaseStepLike[],
  defs: { id: string; name: string }[]
): GanttPhase[] {
  return defs.map((def) => {
    const own = steps.filter((s) => s.phase_id === def.id);
    const starts = own.map((s) => s.planned_start).filter(Boolean) as string[];
    const ends = own.map((s) => s.planned_end).filter(Boolean) as string[];
    // The same sum as Procurement: a step in progress counts as half.
    const p = stepsProgress(own);
    return {
      id: def.id,
      name: def.name,
      start: starts.length ? starts.sort()[0]! : null,
      end: ends.length ? ends.sort()[ends.length - 1]! : null,
      pct: own.length ? p.pct : 0,
      status: p.status === "na" ? "not_started" : p.status,
      steps: own.length,
      counted: p.total,
      earned: p.done + p.inProgress * IN_PROGRESS_CREDIT,
    };
  });
}

/** A package's progress over all its steps, as Procurement shows it. */
export function packagePct(phases: Pick<GanttPhase, "steps" | "counted" | "earned">[]): number {
  if (!phases.some((p) => p.steps > 0)) return 0;
  const counted = phases.reduce((n, p) => n + p.counted, 0);
  return counted ? Math.round((phases.reduce((n, p) => n + p.earned, 0) / counted) * 100) : 100;
}

/** Local "today" as a UTC day number (dates in the app are calendar dates). */
export function todayDay(now = new Date()) {
  const iso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return isoToDay(iso);
}
