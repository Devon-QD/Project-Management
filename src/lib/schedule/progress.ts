import {
  computeCpm,
  cpmDeadlineOffset,
  cpmLinks,
  cpmTaskDuration,
} from "@/lib/schedule/cpm";
import { deadlineDate } from "@/lib/schedule/deadline";
import type { WorkCalendar } from "@/lib/working-days";
import type { Task } from "@/modules/tasks/store";

/**
 * Duration-weighted schedule progress. One definition of "% complete" shared
 * by the dashboard, project header, Cost/EVM page and the project report, so
 * the S-curve's actual line always ends on the headline % complete.
 */

export type DateSpan = { start: string | null; end: string | null };
export type BaselineDates = Map<string, DateSpan>;

const DAY_MS = 86_400_000;

export function isoDay(iso: string): number {
  return Math.floor(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY_MS);
}

export function dayIso(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/** Calendar date (YYYY-MM-DD) of an instant in America/Port_of_Spain. */
export function tzDateIso(at: Date | string = new Date()): string {
  const d = typeof at === "string" ? new Date(at) : at;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Port_of_Spain",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

/**
 * Date and time (YYYY-MM-DDTHH:MM) of an instant in America/Port_of_Spain:
 * the status moment for part-day scheduling (1.25).
 */
export function tzMomentIso(at: Date | string = new Date()): string {
  const d = typeof at === "string" ? new Date(at) : at;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Port_of_Spain",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const hh = parts.find((p) => p.type === "hour")?.value ?? "00";
  const mm = parts.find((p) => p.type === "minute")?.value ?? "00";
  return `${tzDateIso(d)}T${hh.padStart(2, "0")}:${mm.padStart(2, "0")}`;
}

/** Cancelled and N/A tasks do not carry schedule weight or count as incomplete. */
export function isExcludedFromScheduleWeight(
  status: Task["status"] | null | undefined
) {
  return status === "cancelled" || status === "na";
}

/** Leaf tasks that still count toward % complete (not cancelled, not N/A). */
export function scheduleLeaves(tasks: Task[]): Task[] {
  const live = tasks.filter(
    (t) => !t.deleted_at && !isExcludedFromScheduleWeight(t.status)
  );
  const parents = new Set(
    live.map((t) => t.parent_id).filter((id): id is string => Boolean(id))
  );
  return live.filter((t) => !parents.has(t.id));
}

function spanOf(t: Task, baseline?: BaselineDates): DateSpan {
  const b = baseline?.get(t.id);
  if (b?.start && b?.end) return b;
  return { start: t.start_date, end: t.end_date };
}

/** Inclusive calendar-day duration; undated tasks weigh one day. */
export function taskWeight(span: DateSpan): number {
  if (!span.start || !span.end) return 1;
  return Math.max(1, isoDay(span.end) - isoDay(span.start) + 1);
}

function clamp01(n: number) {
  return Math.min(1, Math.max(0, n));
}

/** Unrounded duration-weighted % complete (0–100). */
export function weightedPctExact(tasks: Task[]): number {
  const leaves = scheduleLeaves(tasks);
  let w = 0;
  let acc = 0;
  for (const t of leaves) {
    const wt = taskWeight({ start: t.start_date, end: t.end_date });
    const p = t.status === "done" ? 100 : Math.min(100, Math.max(0, t.progress));
    w += wt;
    acc += wt * p;
  }
  if (w === 0) {
    const hasNa = tasks.some((t) => !t.deleted_at && t.status === "na");
    return hasNa ? 100 : 0;
  }
  return acc / w;
}

export function weightedPctComplete(tasks: Task[]): number {
  return Math.round(weightedPctExact(tasks));
}

function timelineBounds(leaves: Task[], baseline?: BaselineDates) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const t of leaves) {
    for (const s of [spanOf(t, baseline), { start: t.start_date, end: t.end_date }]) {
      if (s.start) lo = Math.min(lo, isoDay(s.start));
      if (s.end) hi = Math.max(hi, isoDay(s.end));
    }
  }
  return Number.isFinite(lo) && Number.isFinite(hi) ? { lo, hi } : null;
}

/**
 * Envelope of live schedule dates (min start, max finish). Cancelled and N/A
 * tasks are ignored. Does not invent dates — missing sides stay null.
 */
export function scheduleDateSpan(
  tasks: Pick<Task, "start_date" | "end_date" | "deleted_at" | "status">[]
): DateSpan {
  let lo = Infinity;
  let hi = -Infinity;
  for (const t of tasks) {
    if (t.deleted_at || isExcludedFromScheduleWeight(t.status)) continue;
    if (t.start_date) lo = Math.min(lo, isoDay(t.start_date));
    if (t.end_date) hi = Math.max(hi, isoDay(t.end_date));
  }
  return {
    start: Number.isFinite(lo) ? dayIso(lo) : null,
    end: Number.isFinite(hi) ? dayIso(hi) : null,
  };
}

/** Stored project dates, else the imported/live schedule envelope. */
export function projectRowDates(
  project: { start_date: string | null; end_date: string | null },
  tasks: Pick<Task, "start_date" | "end_date" | "deleted_at" | "status">[]
): { start_date: string | null; end_date: string | null } {
  const span = scheduleDateSpan(tasks);
  return {
    start_date: project.start_date ?? span.start,
    end_date: project.end_date ?? span.end,
  };
}

/** Share of a clock day before "HH:MM" (part-day dates, 1.25). */
function clockShare(time: string | null | undefined): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time ?? "");
  return m ? Math.min(1, (Number(m[1]) * 60 + Number(m[2])) / 1440) : null;
}

/**
 * Planned % complete by day, with each leaf's weight and span worked out once
 * (`plannedPctAt` parsed every leaf's dates again for every day asked;
 * 1.30.1). The arithmetic is the same, step for step. `monotone` is true
 * when every weight is a number: each leaf's share then never falls as the
 * moment moves on (a span that ends before it starts is a step), so the
 * curve never falls either.
 */
function plannedCurve(tasks: Task[], baseline?: BaselineDates) {
  const leaves = scheduleLeaves(tasks);
  const bounds = timelineBounds(leaves, baseline);
  const n = leaves.length;
  const weight = new Float64Array(n);
  const start = new Float64Array(n);
  const end = new Float64Array(n);
  const dated = new Uint8Array(n);
  let w = 0;
  let monotone = true;
  for (let i = 0; i < n; i++) {
    const t = leaves[i]!;
    const span = spanOf(t, baseline);
    const wt = taskWeight(span);
    weight[i] = wt;
    w += wt;
    if (span.start && span.end) {
      dated[i] = 1;
      const own = span.start === t.start_date && span.end === t.end_date;
      start[i] = isoDay(span.start) + ((own ? clockShare(t.start_time) : null) ?? 0);
      end[i] = isoDay(span.end) + ((own ? clockShare(t.end_time) : null) ?? 1);
    }
    if (!Number.isFinite(wt)) monotone = false;
  }
  /** Planned % at the end of `day`, or at "HH:MM" on it. */
  const at = (day: number, time?: string | null): number => {
    const atShare = clockShare(time);
    const point = atShare == null ? day + 1 : day + atShare;
    let acc = 0;
    for (let i = 0; i < n; i++) {
      const wt = weight[i]!;
      if (dated[i]) {
        const s = start[i]!;
        const e = end[i]!;
        acc += wt * clamp01(e > s ? (point - s) / (e - s) : point >= e ? 1 : 0);
      } else if (bounds && day >= bounds.hi) {
        acc += wt;
      }
    }
    return w === 0 ? 0 : (acc / w) * 100;
  };
  return { bounds, at, monotone };
}

/**
 * Planned % complete at the end of `day`, from baseline dates (falling back
 * to current dates), each task earning its weight linearly across its span.
 * With part-day scheduling (1.25) the status moment may carry a time
 * (`at`, "HH:MM"), and tasks on their current dates with times start and
 * finish at those times; without either the result is as before.
 */
export function plannedPctAt(
  tasks: Task[],
  day: number,
  baseline?: BaselineDates,
  at?: string | null
): number {
  return plannedCurve(tasks, baseline).at(day, at);
}

/**
 * Earned % by `day`. Without a progress history, each task's reported
 * progress is spread evenly from its start to the day it was earned by
 * (its finish if done on/before the as-of date, otherwise the as-of date),
 * so at the as-of date this equals the weighted % complete.
 */
function earnedPctBy(tasks: Task[], day: number, asOf: number): number {
  const leaves = scheduleLeaves(tasks);
  let w = 0;
  let acc = 0;
  for (const t of leaves) {
    const wt = taskWeight({ start: t.start_date, end: t.end_date });
    w += wt;
    const p = Math.max(0, Math.min(100, t.progress)) / 100;
    if (p === 0) continue;
    const end =
      t.status === "done" && t.end_date && isoDay(t.end_date) <= asOf ? isoDay(t.end_date) : asOf;
    const start = t.start_date ? Math.min(isoDay(t.start_date), end) : end;
    const frac = day >= end ? 1 : day < start ? 0 : (day - start + 1) / (end - start + 1);
    acc += wt * p * frac;
  }
  return w === 0 ? 0 : (acc / w) * 100;
}

export type SCurvePoint = {
  date: string;
  planned: number;
  /** null after the as-of date (future). */
  actual: number | null;
};

/**
 * Duration-weighted S-curve. Planned comes from baseline dates. Actual is
 * earned progress (see `earnedPctBy`); at the as-of date it is exactly the
 * weighted % complete, so the curve and the headline KPI agree.
 */
export function sCurve(
  tasks: Task[],
  opts: { asOf: string; baseline?: BaselineDates; maxPoints?: number }
): SCurvePoint[] {
  const leaves = scheduleLeaves(tasks);
  const bounds = timelineBounds(leaves, opts.baseline);
  if (!bounds) return [];
  const asOf = isoDay(opts.asOf);
  const lo = Math.min(bounds.lo, asOf);
  const hi = Math.max(bounds.hi, asOf);
  const maxPoints = opts.maxPoints ?? 40;
  const step = Math.max(1, Math.ceil((hi - lo) / (maxPoints - 1)));
  const days = new Set<number>();
  for (let d = lo; d < hi; d += step) days.add(d);
  days.add(hi);
  if (asOf >= lo) days.add(asOf);
  const current = weightedPctExact(tasks);
  const curve = plannedCurve(tasks, opts.baseline);
  return [...days]
    .sort((a, b) => a - b)
    .map((d) => ({
      date: dayIso(d),
      planned: round1(curve.at(d)),
      actual:
        d > asOf
          ? null
          : d === asOf
            ? round1(current)
            : round1(Math.min(current, earnedPctBy(tasks, d, asOf))),
    }));
}

export function round1(n: number) {
  return Math.round(n * 10) / 10;
}

export type ScheduleVariance = {
  plannedPct: number;
  actualPct: number;
  /** actual − planned, percentage points. */
  svPts: number;
  /** Negative = behind plan, positive = ahead (calendar days). */
  svDays: number;
  spi: number;
};

export function scheduleVariance(
  tasks: Task[],
  opts: { asOf: string; baseline?: BaselineDates }
): ScheduleVariance {
  const asOf = isoDay(opts.asOf);
  const curve = plannedCurve(tasks, opts.baseline);
  const planned = curve.at(asOf);
  const actual = weightedPctExact(tasks);
  const bounds = curve.bounds;
  let svDays = 0;
  if (bounds && asOf >= bounds.lo) {
    // Earliest day the plan reached today's actual progress.
    let reached = bounds.hi;
    if (actual <= 0) reached = bounds.lo - 1;
    else if (curve.monotone) {
      // The curve never falls, so the first day at or over the target is
      // found by halving [lo, hi] (the same day the day-by-day walk finds,
      // in ~14 looks instead of one per day of a 29-year plan; 1.30.1).
      let lo = bounds.lo;
      let hi = bounds.hi + 1;
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        if (curve.at(mid) >= actual - 1e-9) hi = mid;
        else lo = mid + 1;
      }
      if (lo <= bounds.hi) reached = lo;
    } else {
      for (let d = bounds.lo; d <= bounds.hi; d++) {
        if (curve.at(d) >= actual - 1e-9) {
          reached = d;
          break;
        }
      }
    }
    svDays = reached - asOf;
    if (actual >= 100 && planned >= 100) svDays = Math.max(0, svDays);
  }
  return {
    plannedPct: round1(planned),
    actualPct: round1(actual),
    svPts: round1(actual - planned),
    svDays,
    spi: planned <= 0 ? 1 : actual / planned,
  };
}

/**
 * Same CPM call as the Schedule (Gantt) page, so both show one critical path.
 * `contractDeadlines` (task id → date) gives contract-generated tasks their
 * contract deadline, as on the Gantt.
 */
export function criticalTaskIds(
  tasks: Task[],
  calendarFor?: (t: Task) => WorkCalendar | null,
  contractDeadlines?: Readonly<Record<string, string>> | null
): Set<string> {
  const live = tasks.filter(
    (t) => !t.deleted_at && !isExcludedFromScheduleWeight(t.status)
  );
  if (!live.length) return new Set();
  const origin = live
    .map((t) => t.start_date)
    .filter((d): d is string => Boolean(d))
    .sort()[0];
  const cpm = computeCpm(
    live.map((t) => ({
      id: t.id,
      duration_days: cpmTaskDuration(t, calendarFor?.(t) ?? null),
      links: cpmLinks(t.dependencies),
      deadline: origin
        ? cpmDeadlineOffset(
            origin,
            deadlineDate(t, contractDeadlines),
            calendarFor?.(t) ?? null
          )
        : null,
    }))
  );
  return new Set(cpm.filter((r) => r.critical).map((r) => r.id));
}

export function overdueTasks(tasks: Task[], asOfIso: string): Task[] {
  const asOf = isoDay(asOfIso);
  return scheduleLeaves(tasks).filter(
    (t) =>
      t.status !== "done" &&
      t.status !== "na" &&
      t.progress < 100 &&
      t.end_date != null &&
      isoDay(t.end_date) < asOf
  );
}

export type HealthKeyRag = "green" | "amber" | "red" | "na";

export type HealthAssessment = {
  health: HealthKeyRag;
  reasons: string[];
};

/**
 * RAG health from schedule (SPI, overdue, blocked) and, when known, cost
 * (CPI). Projects without tasks have no basis for a rating: "na".
 */
export function assessHealth(input: {
  taskCount: number;
  spi: number;
  cpi?: number | null;
  overdueCount: number;
  criticalOverdueCount: number;
  blockedCount: number;
  /** Live task.at_risk. Does not change RAG — at-risk is not delayed. */
  atRiskCount?: number;
}): HealthAssessment {
  if (input.taskCount === 0) {
    return { health: "na", reasons: ["No tasks yet, so there is nothing to rate."] };
  }
  const red: string[] = [];
  const amber: string[] = [];
  const spi = input.spi;
  if (spi < 0.85) red.push(`SPI ${spi.toFixed(2)} (well behind plan)`);
  else if (spi < 0.95) amber.push(`SPI ${spi.toFixed(2)} (behind plan)`);
  if (input.cpi != null) {
    if (input.cpi < 0.85) red.push(`CPI ${input.cpi.toFixed(2)} (well over cost)`);
    else if (input.cpi < 0.95) amber.push(`CPI ${input.cpi.toFixed(2)} (over cost)`);
  }
  if (input.criticalOverdueCount > 0)
    red.push(`${input.criticalOverdueCount} critical-path task(s) overdue`);
  if (input.blockedCount >= 2) red.push(`${input.blockedCount} tasks blocked`);
  else if (input.blockedCount === 1) amber.push("1 task blocked");
  const nonCriticalOverdue = input.overdueCount - input.criticalOverdueCount;
  if (nonCriticalOverdue > 0) amber.push(`${nonCriticalOverdue} task(s) overdue`);
  const atRisk =
    input.atRiskCount && input.atRiskCount > 0
      ? [`${input.atRiskCount} task(s) flagged at risk`]
      : [];
  if (red.length) return { health: "red", reasons: [...red, ...amber, ...atRisk] };
  if (amber.length) return { health: "amber", reasons: [...amber, ...atRisk] };
  const ok = [`SPI ${spi.toFixed(2)}`];
  if (input.cpi != null) ok.push(`CPI ${input.cpi.toFixed(2)}`);
  return {
    health: "green",
    reasons: [`${ok.join(", ")}; no overdue or blocked tasks.`, ...atRisk],
  };
}
