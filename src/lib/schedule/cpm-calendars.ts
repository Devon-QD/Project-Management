/**
 * Calendars in the CPM (1.32.0): each task counts working time on its own
 * calendar, and tasks on different calendars meet through dates, as in
 * Microsoft Project.
 *
 * Pure (no I/O, no stores).
 *
 * ## Offsets
 *
 * Every CPM offset counts working days on the task's own calendar from one
 * origin date that all tasks share: offset k is the start of the task's
 * k-th working day on or after the origin (0-based) and, as an exclusive
 * finish, the end of its working day k − 1. A part-day offset (1.25) adds
 * the share of that day's working minutes (lib/schedule/part-day.ts). These
 * are the units constraint and deadline offsets already use
 * (`cpmConstraintOffset`, `workingDaysBetween`).
 *
 * ## Crossing a link
 *
 * Before 1.32.0 the CPM compared these offsets directly, as if every task
 * were on one calendar. On a programme with 5-, 6- and 7-day crews that
 * reads "working day 400" of one crew as "working day 400" of another, which
 * can be months apart, and float came out wrong (Orion: 4,336 tasks
 * critical). Now a link goes through a date, the way auto-schedule places
 * tasks:
 *
 * - a predecessor's finish is the end of its last working day (midnight
 *   after it), so a 5-day crew finishing Friday lets a 7-day crew start on
 *   Saturday and a 5-day successor on Monday;
 * - a predecessor's start is the start of its first working day;
 * - the lag counts working days on the successor's calendar.
 *
 * The backward pass uses the exact inverse: the latest predecessor offset
 * whose forward conversion still fits the successor's late date
 * (`backFinish`, `backStart`). So a driving link has zero float on both
 * sides, and total float (late finish − early finish) is working time on
 * the task's own calendar.
 *
 * Tasks whose calendars are the same (same working days, exceptions and
 * hours) need no conversion: their arithmetic is exactly what it was
 * before, so a single-calendar project gets the answers it always had.
 */
import {
  fromWorkOffset,
  toWorkOffset,
  workClock,
  type WorkClock,
} from "@/lib/schedule/part-day";
import type { TimedWorkCalendar } from "@/lib/schedule/working-time";
import {
  countWorkingDayNumbers,
  dayNumberIso,
  isoDayNumber,
  workingDayNumberTest,
  type WorkCalendar,
} from "@/lib/working-days";

type Cal = WorkCalendar | TimedWorkCalendar | null;

/** What the CPM needs to know about a task's calendar. */
export type CpmCalendarRef = {
  /** The task's working calendar; null = the built-in Monday–Friday less T&T holidays. */
  calendar?: Cal;
  /** Hours per day on it (8 when unset): the standard day for part-day offsets. */
  hoursPerDay?: number | null;
};

const EPS = 1e-9;
/** Longest walk an axis makes to find working days (about 220 years each way). */
const MAX_SCAN_DAYS = 80_000;
const DEFAULT_HPD = 8;

// ------------------------------------------------------------------ keys

const keys = new WeakMap<object, string>();

/**
 * A calendar's content as a key: weekdays, exceptions (date, working,
 * hours) and working times. Two calendar rows with the same content are one
 * calendar to the CPM. Cached per object: rows are built whole, never
 * edited in place.
 */
function calendarKey(cal: Cal | undefined): string {
  if (!cal) return "builtin";
  const hit = keys.get(cal);
  if (hit != null) return hit;
  const timed = cal as TimedWorkCalendar;
  const key = JSON.stringify([
    cal.weekdays.map(Boolean),
    cal.exceptions.map((e) => [e.date, Boolean(e.working), (e as TimedWorkCalendar["exceptions"][number]).times ?? null]),
    timed.times ?? null,
    typeof timed.hoursPerDay === "number" ? timed.hoursPerDay : null,
  ]);
  keys.set(cal, key);
  return key;
}

function hoursOf(ref: CpmCalendarRef): number {
  if (typeof ref.hoursPerDay === "number" && ref.hoursPerDay > 0) return ref.hoursPerDay;
  const own = (ref.calendar as TimedWorkCalendar | null | undefined)?.hoursPerDay;
  return typeof own === "number" && own > 0 ? own : DEFAULT_HPD;
}

/** The key the CPM groups tasks by: calendar content and hours per day. */
export function cpmCalendarKey(ref: CpmCalendarRef): string {
  return `${calendarKey(ref.calendar)}|${hoursOf(ref)}`;
}

// ------------------------------------------------------------------ axis

/** Working days of one calendar by day number (days since 1970-01-01), from the origin. */
class DayAxis {
  private readonly works: (k: number) => boolean;
  /** fwd[i] = the i-th working day on or after the origin; back[i] = the (i+1)-th before it. */
  private readonly fwd: number[] = [];
  private readonly back: number[] = [];
  private fNext: number;
  private bNext: number;
  private fDone = false;
  private bDone = false;

  constructor(
    readonly origin: number,
    readonly cal: Cal
  ) {
    this.works = workingDayNumberTest(cal);
    this.fNext = origin;
    this.bNext = origin - 1;
  }

  /** Working days in [origin, day); negative (those in [day, origin)) before the origin. */
  index(day: number): number {
    if (day === this.origin) return 0;
    if (day > this.origin) return countWorkingDayNumbers(this.origin, day - 1, this.cal);
    const before = countWorkingDayNumbers(day, this.origin - 1, this.cal);
    return before ? -before : 0;
  }

  /** The day number of working day i (0 = the first on or after the origin). */
  at(i: number): number {
    if (i >= 0) {
      while (this.fwd.length <= i && !this.fDone) {
        const limit = this.origin + MAX_SCAN_DAYS;
        while (this.fNext < limit && !this.works(this.fNext)) this.fNext += 1;
        if (this.fNext >= limit) this.fDone = true;
        else this.fwd.push(this.fNext++);
      }
      if (i < this.fwd.length) return this.fwd[i]!;
      // No more working days found (a calendar with none, or a date far
      // beyond any schedule): count on one a day, so dates stay in order.
      const last = this.fwd.length ? this.fwd[this.fwd.length - 1]! : this.origin - 1;
      return last + (i - this.fwd.length + 1);
    }
    const k = -i - 1;
    while (this.back.length <= k && !this.bDone) {
      const limit = this.origin - MAX_SCAN_DAYS;
      while (this.bNext > limit && !this.works(this.bNext)) this.bNext -= 1;
      if (this.bNext <= limit) this.bDone = true;
      else this.back.push(this.bNext--);
    }
    if (k < this.back.length) return this.back[k]!;
    const first = this.back.length ? this.back[this.back.length - 1]! : this.origin;
    return first - (k - this.back.length + 1);
  }
}

// ------------------------------------------------------------------ set

/**
 * The calendars of one CPM run, by group number, with the conversions a
 * link makes between them. `a` and `b` are group numbers; a conversion
 * within one group is never asked for (it is the identity).
 */
export type CpmCalendarSet = {
  origin: string;
  /** Number of distinct calendars. */
  count: number;
  /** A finish offset on `a` (exclusive end) as an offset on `b`. */
  finish(a: number, b: number, x: number): number;
  /** A start offset on `a` as an offset on `b`. */
  start(a: number, b: number, x: number): number;
  /** The latest finish offset y on `b` with `finish(b, a, y) <= late`. */
  backFinish(a: number, b: number, late: number): number;
  /** The latest start offset y on `b` with `start(b, a, y) <= late`. */
  backStart(a: number, b: number, late: number): number;
};

function whole(x: number): number | null {
  const r = Math.round(x);
  return Math.abs(x - r) < EPS ? r : null;
}

function calendarSet(origin: string, refs: CpmCalendarRef[]): CpmCalendarSet {
  const o = isoDayNumber(origin)!;
  const axes = refs.map((r) => new DayAxis(o, r.calendar ?? null));
  const clocks: (WorkClock | null)[] = refs.map(() => null);
  const clock = (g: number): WorkClock =>
    (clocks[g] ??= workClock(origin, refs[g]!.calendar ?? null, hoursOf(refs[g]!)));
  const day = (iso: string) => isoDayNumber(iso.slice(0, 10)) ?? o;
  /** A moment (date, and a time when it is not a day boundary) as an offset on g. */
  const offsetAt = (g: number, m: { date: string; time: string | null }, finishSide: boolean) =>
    m.time
      ? toWorkOffset(m.date, m.time, clock(g))
      : axes[g]!.index(day(m.date) + (finishSide ? 1 : 0));

  const finish = (a: number, b: number, x: number): number => {
    if (!Number.isFinite(x)) return x;
    const k = whole(x);
    if (k != null) return axes[b]!.index(axes[a]!.at(k - 1) + 1);
    return offsetAt(b, fromWorkOffset(x, clock(a), "finish"), true);
  };
  const start = (a: number, b: number, x: number): number => {
    if (!Number.isFinite(x)) return x;
    const k = whole(x);
    if (k != null) return axes[b]!.index(axes[a]!.at(k));
    return offsetAt(b, fromWorkOffset(x, clock(a), "start"), false);
  };
  const backFinish = (a: number, b: number, late: number): number => {
    if (!Number.isFinite(late)) return late;
    const k = whole(late);
    // The latest moment `a` has done `late` days is the start of its working day `late`.
    if (k != null) return axes[b]!.index(axes[a]!.at(k));
    return offsetAt(b, fromWorkOffset(late, clock(a), "start"), false);
  };
  const backStart = (a: number, b: number, late: number): number => {
    if (!Number.isFinite(late)) return late;
    const k = whole(late);
    // b may start on any of its working days up to and including a's day `late`.
    if (k != null) return axes[b]!.index(axes[a]!.at(k) + 1) - 1;
    const y = offsetAt(b, fromWorkOffset(late, clock(a), "start"), false);
    if (start(b, a, y) <= late + EPS) return y;
    // That moment is b's time off: start just before it instead.
    const w = whole(y);
    return w != null ? w - 1 : y - 1 / (hoursOf(refs[b]!) * 60);
  };
  return { origin, count: refs.length, finish, start, backFinish, backStart };
}

/**
 * Calendar groups for a CPM run: each row's group number and the set of
 * calendars. Null when the rows share one calendar (or no calendar is
 * given, or there is no valid origin): every offset is then on one axis,
 * as before 1.32.0.
 */
export function cpmCalendarGroups(
  rows: readonly CpmCalendarRef[],
  origin: string | null | undefined
): { group: Int32Array; set: CpmCalendarSet } | null {
  if (!origin || isoDayNumber(origin.slice(0, 10)) == null || rows.length < 2) return null;
  const byKey = new Map<string, number>();
  const refs: CpmCalendarRef[] = [];
  const group = new Int32Array(rows.length);
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    const key = cpmCalendarKey(r);
    let g = byKey.get(key);
    if (g == null) {
      g = refs.length;
      byKey.set(key, g);
      refs.push(r);
    }
    group[i] = g;
  }
  if (refs.length < 2) return null;
  return { group, set: calendarSet(origin.slice(0, 10), refs) };
}

/** The date of working day `i` on a calendar from `origin` (tests and explanations). */
export function cpmDayOf(origin: string, calendar: Cal, i: number): string {
  return dayNumberIso(new DayAxis(isoDayNumber(origin.slice(0, 10))!, calendar).at(i));
}

/**
 * `cpmDayOf` for many offsets on one calendar: one axis, walked once
 * (each `cpmDayOf` call walks from the origin again).
 */
export function cpmDayAxis(origin: string, calendar: Cal): (i: number) => string {
  const axis = new DayAxis(isoDayNumber(origin.slice(0, 10))!, calendar);
  return (i) => dayNumberIso(axis.at(i));
}
