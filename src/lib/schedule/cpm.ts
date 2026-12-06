import { computeCpmFast } from "@/lib/schedule/cpm-graph";
import { hasTimes, isHourLag, linkLagDays, spanWorkDays, workClock, type LagLike } from "@/lib/schedule/part-day";
import {
  countWorkingDays,
  workingDaysBetween,
  type WorkCalendar,
} from "@/lib/working-days";

export type CpmLink = {
  id: string;
  type?: "FS" | "SS" | "FF" | "SF" | null;
  /** Working days; fractional for a lag given in hours. */
  lag?: number | null;
  /** The lag in working hours when it was given in hours (1.25): `lag` is then exact, not whole days. */
  hours?: number | null;
};

export type CpmConstraintType =
  "ASAP" | "ALAP" | "MSO" | "MFO" | "SNET" | "SNLT" | "FNET" | "FNLT";

export type CpmConstraint = {
  type?: CpmConstraintType | string | null;
  /** Day offset from the same origin as `es` (file/project start = 0). */
  offset?: number | null;
};

export type CpmTask = {
  id: string;
  /**
   * Working days from start to finish. A split task passes its span (first
   * piece's start to last piece's finish), not its work days, so links
   * behave as in Microsoft Project.
   */
  duration_days: number;
  /** Zero-length event: takes no days, so successors are not pushed a day. */
  milestone?: boolean;
  /** Finish-to-start predecessors (used when `links` is absent). */
  depends_on?: string[];
  /** Typed predecessor links with lag (days). */
  links?: CpmLink[];
  constraint?: CpmConstraint;
  /**
   * Deadline as a finish offset (same units as a "finish no later than"
   * constraint, see {@link cpmDeadlineOffset}). Unlike a constraint it never
   * moves the task: it only caps the late finish, so total float goes
   * negative when the task is planned to finish after it (as in Project).
   */
  deadline?: number | null;
};

export type CpmResult = {
  id: string;
  es: number;
  ef: number;
  ls: number;
  lf: number;
  slack: number;
  /** Days this task can slip without delaying any successor's early start. */
  freeFloat: number;
  critical: boolean;
};

type ResolvedLink = {
  id: string;
  type: "FS" | "SS" | "FF" | "SF";
  lag: number;
};

function linksOf(t: CpmTask): ResolvedLink[] {
  const raw: CpmLink[] = t.links ?? (t.depends_on ?? []).map((id) => ({ id }));
  return raw.map((l) => ({
    id: l.id,
    type: l.type ?? "FS",
    lag: Number.isFinite(l.lag) ? Number(l.lag) : 0,
  }));
}

function constraintOf(t: CpmTask) {
  const type = (t.constraint?.type ?? "ASAP").toUpperCase();
  const offset = t.constraint?.offset;
  const hasOffset = offset != null && Number.isFinite(offset);
  return { type, offset: hasOffset ? Number(offset) : null };
}

/** SNET/MSO clamp early start; FNET/MFO clamp early finish (as start = finish − duration). */
function clampEarlyStart(t: CpmTask, start: number, d: number) {
  const { type, offset } = constraintOf(t);
  if (offset == null) return start;
  if (type === "SNET") return Math.max(start, offset);
  if (type === "MSO") return offset;
  if (type === "FNET") return Math.max(start, offset - d);
  if (type === "MFO") return offset - d;
  return start;
}

/** SNLT/FNLT clamp late dates. */
function clampLateFinish(t: CpmTask, finish: number, d: number) {
  const { type, offset } = constraintOf(t);
  if (offset == null) return finish;
  if (type === "SNLT") return Math.min(finish, offset + d);
  if (type === "FNLT") return Math.min(finish, offset);
  return finish;
}

/**
 * Forward/backward pass CPM on day offsets (0-based), with FS/SS/FF/SF links
 * and lag. Duration in whole days (fractional for part-day tasks); finish =
 * start + duration (exclusive end). Cycles are ignored (their members fall
 * back to offset 0).
 *
 * Runs on the graph engine (cpm-graph.ts: one ordered pass each way, linear
 * in tasks and links). `computeCpmSweeps` below is the original engine and
 * defines the answers: the graph engine is tested to match it field for field.
 */
export function computeCpm(tasks: CpmTask[]): CpmResult[] {
  return computeCpmFast(tasks);
}

/**
 * The original CPM (repeated sweeps until every task is placed; O(n²) on a
 * list out of link order). The reference the graph engine is tested against;
 * not for production use on large schedules.
 */
export function computeCpmSweeps(tasks: CpmTask[]): CpmResult[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const dur = (id: string) => {
    const t = byId.get(id)!;
    if (t.milestone) return 0;
    // A part-day task (1.25) takes less than a day; anything else at least one.
    const d = t.duration_days;
    return d > 0 && d < 1 ? d : Math.max(1, d);
  };
  const links = new Map(
    tasks.map((t) => [
      t.id,
      linksOf(t).filter((l) => byId.has(l.id) && l.id !== t.id),
    ])
  );
  const es = new Map<string, number>();
  const ef = new Map<string, number>();

  const remaining = new Set(tasks.map((t) => t.id));
  let guard = 0;
  while (remaining.size && guard++ < tasks.length * 3) {
    for (const id of [...remaining]) {
      const preds = links.get(id)!;
      if (preds.some((p) => !ef.has(p.id))) continue;
      const d = dur(id);
      let start = 0;
      for (const p of preds) {
        const pS = es.get(p.id)!;
        const pF = ef.get(p.id)!;
        const req =
          p.type === "SS"
            ? pS + p.lag
            : p.type === "FF"
              ? pF + p.lag - d
              : p.type === "SF"
                ? pS + p.lag - d
                : pF + p.lag;
        start = Math.max(start, req);
      }
      start = clampEarlyStart(byId.get(id)!, start, d);
      es.set(id, start);
      ef.set(id, start + d);
      remaining.delete(id);
    }
  }

  const projectEnd = Math.max(0, ...[...ef.values()]);
  const lf = new Map<string, number>();
  const ls = new Map<string, number>();

  const successors = new Map<
    string,
    { id: string; type: string; lag: number }[]
  >();
  for (const t of tasks) {
    for (const l of links.get(t.id)!) {
      const list = successors.get(l.id) ?? [];
      list.push({ id: t.id, type: l.type, lag: l.lag });
      successors.set(l.id, list);
    }
  }

  const remainingB = new Set(tasks.map((t) => t.id));
  guard = 0;
  while (remainingB.size && guard++ < tasks.length * 3) {
    for (const id of [...remainingB]) {
      const succs = successors.get(id) ?? [];
      if (succs.some((s) => !ls.has(s.id))) continue;
      const d = dur(id);
      let finish = projectEnd;
      for (const s of succs) {
        const sS = ls.get(s.id)!;
        const sF = lf.get(s.id)!;
        const req =
          s.type === "SS"
            ? sS - s.lag + d
            : s.type === "FF"
              ? sF - s.lag
              : s.type === "SF"
                ? sF - s.lag + d
                : sS - s.lag;
        finish = Math.min(finish, req);
      }
      finish = clampLateFinish(byId.get(id)!, finish, d);
      const deadline = byId.get(id)!.deadline;
      if (deadline != null && Number.isFinite(deadline)) {
        finish = Math.min(finish, Number(deadline));
      }
      lf.set(id, finish);
      ls.set(id, finish - d);
      remainingB.delete(id);
    }
  }

  for (const t of tasks) {
    if (constraintOf(t).type !== "ALAP") continue;
    const lateS = ls.get(t.id);
    const lateF = lf.get(t.id);
    if (lateS == null || lateF == null) continue;
    // A deadline pulls an ALAP task in to finish on it (as in Project), but
    // never earlier than its predecessors allow.
    if (lateS < (es.get(t.id) ?? 0)) continue;
    es.set(t.id, lateS);
    ef.set(t.id, lateF);
  }

  const projectEndFinal = Math.max(0, ...[...ef.values()]);

  return tasks.map((t) => {
    const earlyS = es.get(t.id) ?? 0;
    const earlyF = ef.get(t.id) ?? earlyS + 1;
    const lateS = ls.get(t.id) ?? earlyS;
    const lateF = lf.get(t.id) ?? earlyF;
    const slack = lateS - earlyS;
    const succs = successors.get(t.id) ?? [];
    let free = succs.length
      ? Number.POSITIVE_INFINITY
      : projectEndFinal - earlyF;
    for (const s of succs) {
      const sS = es.get(s.id) ?? earlyS;
      const sF = ef.get(s.id) ?? earlyF;
      const gap =
        s.type === "SS"
          ? sS - s.lag - earlyS
          : s.type === "FF"
            ? sF - s.lag - earlyF
            : s.type === "SF"
              ? sF - s.lag - earlyS
              : sS - s.lag - earlyF;
      free = Math.min(free, gap);
    }
    const freeFloat = Number.isFinite(free) ? Math.max(0, free) : 0;
    return {
      id: t.id,
      es: earlyS,
      ef: earlyF,
      ls: lateS,
      lf: lateF,
      slack,
      freeFloat,
      // Negative float (a missed deadline or "no later than" date) is
      // critical too, as in Project.
      critical: slack <= 0,
    };
  });
}

/**
 * CPM input for a task row. A lag given in hours (1.25) becomes working days
 * at `hoursPerDay` (8 when unset).
 */
export function cpmLinks(
  deps:
    | ({
        depends_on_task_id: string;
        type: CpmLink["type"];
        lag_days: number | null;
      } & LagLike)[]
    | undefined
    | null,
  hoursPerDay?: number | null
): CpmLink[] {
  const list = Array.isArray(deps) ? deps : [];
  return list.map((d) => ({
    id: d.depends_on_task_id,
    type: d.type,
    lag: linkLagDays(d, hoursPerDay),
    ...(isHourLag(d) ? { hours: d.lag_hours } : {}),
  }));
}

export function durationDays(start: string | null, end: string | null) {
  if (!start || !end) return 1;
  const a = new Date(start).getTime();
  const b = new Date(end).getTime();
  return Math.max(1, Math.round((b - a) / 86_400_000));
}

/**
 * CPM duration in working days when a schedule calendar is present.
 * FIDIC clocks stay on calendar days (`modules/contracts/calendar`) and must
 * not be passed a schedule calendar.
 */
export function cpmDurationDays(
  start: string | null,
  end: string | null,
  calendar?: WorkCalendar | null
) {
  if (!calendar) return durationDays(start, end);
  if (!start || !end) return 1;
  return Math.max(1, countWorkingDays(start, end, calendar));
}

/**
 * Links for the whole-day engines (levelling, Recover the finish): an hour
 * lag counts as its nearest whole days (`lag_days`), as those engines move
 * tasks by whole working days.
 */
export function cpmDayLinks(
  deps: { depends_on_task_id: string; type: CpmLink["type"]; lag_days: number | null }[] | undefined | null
): CpmLink[] {
  const list = Array.isArray(deps) ? deps : [];
  return list.map((d) => ({ id: d.depends_on_task_id, type: d.type, lag: d.lag_days }));
}

/**
 * CPM duration for a task row: `cpmDurationDays` for whole days, and
 * fractional working days on its calendar for a part-day task (1.25).
 */
export function cpmTaskDuration(
  t: {
    start_date: string | null;
    end_date: string | null;
    start_time?: string | null;
    end_time?: string | null;
  },
  calendar?: WorkCalendar | null,
  hoursPerDay?: number | null
): number {
  if (!hasTimes(t) || !t.start_date) return cpmDurationDays(t.start_date, t.end_date, calendar);
  const clock = workClock(t.start_date, calendar ?? null, hoursPerDay);
  const d = spanWorkDays(
    { start: t.start_date, finish: t.end_date, start_time: t.start_time, end_time: t.end_time },
    clock
  );
  return d > 0 ? d : 1;
}

const FINISH_CONSTRAINTS = new Set(["FNET", "FNLT", "MFO"]);

/**
 * A constraint date as a CPM day offset from `origin`, in the same units as
 * `cpmDurationDays` for that calendar. Without a calendar both are plain day
 * deltas. With one, durations count working days including both ends, so a
 * finish constraint lands after its date and a start constraint on it.
 */
export function cpmConstraintOffset(
  origin: string,
  type: string | null | undefined,
  date: string | null | undefined,
  calendar?: WorkCalendar | null
): number | null {
  if (!date) return null;
  if (!calendar) return dayDelta(origin, date);
  const finish = FINISH_CONSTRAINTS.has((type ?? "").toUpperCase());
  return workingDaysBetween(
    origin,
    finish ? addDaysIso(date, 1) : date.slice(0, 10),
    calendar
  );
}

/**
 * A deadline date as a CPM finish offset from `origin`: the same rule as a
 * "finish no later than" date, so a task finishing on its deadline has zero
 * float from it and one finishing a working day later has −1.
 */
export function cpmDeadlineOffset(
  origin: string,
  date: string | null | undefined,
  calendar?: WorkCalendar | null
): number | null {
  return cpmConstraintOffset(origin, "FNLT", date, calendar);
}

export function addDaysIso(start: string, days: number) {
  const d = new Date(start);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Signed whole-day delta (can be 0 or negative). Not a duration. */
export function dayDelta(from: string, to: string) {
  const a = Date.parse(`${from.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${to.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}
