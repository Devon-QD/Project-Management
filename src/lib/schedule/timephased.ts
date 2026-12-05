/**
 * Timephased work: how many hours an assignment puts on each day.
 *
 * Pure (no I/O, no stores), so the server and the usage grid run the same
 * code. This is the one place that turns an assignment into hours per day.
 * Cost loading, over-allocation, levelling, the load heatmap and earned
 * value's planned value all read `spreadAssignment`, so they cannot
 * disagree.
 *
 * ## The rules
 *
 * - **Which days.** The days between the task's start and finish that this
 *   resource works on this task: resource and task calendars both when both
 *   are set (Microsoft Project's rule), else whichever one is set, else the
 *   project calendar, else Monday–Friday less T&T fixed holidays. A split
 *   task (`segments`) only works inside its pieces. When no day in the span
 *   is a working day, every calendar day in it carries the hours, so cost is
 *   never lost; those days are marked `offCalendar` and are not load (the
 *   resource does not work them).
 * - **How many hours.** `work_hours`, or days × hours per day × units when it
 *   is empty (the same rule as effort.ts).
 * - **Flat** (the default): the hours are shared evenly over those days and
 *   the load each day is the assigned units, exactly as before contours.
 * - **Contours**: each day gets the hours in proportion to the contour's
 *   weight for its place in the assignment (contours.ts). The total is
 *   kept; task types decide whether the dates move (see `contourDuration`).
 * - **Typed days** (`schedule_assignment_days`): a day a person typed has
 *   exactly those hours. The rest of the hours (work − typed) are shared
 *   over the other days by the contour, so typing one day never changes the
 *   others. Typing a day changes the assignment's total; callers save the
 *   new total as `work_hours` (`totalAfterEdits`).
 * - **Overtime** (planned, release D): part of the work. Regular hours =
 *   work − overtime. Both are spread the same way; typed days carry their
 *   own overtime. Load counts regular hours only.
 * - **Load** (units on a day, 1 = 100%): flat assignments load the assigned
 *   units on every day; any other shape loads regular hours ÷ hours per day.
 * - **Working times** (release H): when the calendar that decides the days
 *   holds shift hours (lib/schedule/working-time.ts), each day counts its
 *   own hours instead of hours per day. A half-day Friday on an 8-hour
 *   calendar takes half a day's share, empty work reads as the hours of the
 *   days × units, and load is that day's hours ÷ the day's own hours. Each
 *   day's weight is its hours ÷ hours per day, so a calendar without working
 *   times (every weight exactly 1) gives exactly what it gave before.
 * - **Part days** (release I): a task with a start or finish time
 *   (`start_time`, `end_time`) works only part of its first and last days:
 *   from its start time to the end of the day, and from the day's start to
 *   its finish time, on the task's calendar. Those days weigh that share of
 *   their hours, empty work counts only those hours, and load on them is
 *   hours ÷ the whole day's hours, so two 4 h jobs on one day load 100 %.
 *   A task without times has no partial days.
 */
import { contourDays, contourOf, contourWeights, type Contour } from "@/lib/schedule/contours";
import { DEFAULT_HOURS_PER_DAY, effortTypeOf, type EffortType } from "@/lib/schedule/effort";
import { normalizeTime } from "@/lib/schedule/part-day";
import {
  bothCalendarsHoursOn,
  calendarHoursOn,
  workMinutesBetween,
  workMinutesOnDay,
} from "@/lib/schedule/working-time";
import { isWorkingDay, type WorkCalendar } from "@/lib/working-days";

export type DayHours = {
  /** YYYY-MM-DD. */
  date: string;
  hours: number;
  overtime_hours?: number | null;
};

export type SpreadAssignmentInput = {
  /** 1 = 100%. */
  units: number;
  /** Total planned work, overtime included. Null = days × hours per day × units. */
  work_hours?: number | null;
  contour?: Contour | string | null;
  /** Days a person typed. They win over the contour. */
  days?: readonly DayHours[] | null;
  /** Planned overtime hours within the work (release D). */
  overtime_hours?: number | null;
};

export type SpreadSegment = { start: string; finish: string };

export type SpreadTaskInput = {
  start: string | null;
  /** Inclusive last day. Null = the start day. */
  finish: string | null;
  /** Working pieces of a split task (release C). No hours fall between them. */
  segments?: readonly SpreadSegment[] | null;
  /** Part-day dates (release I): the start and finish times ("HH:MM"); null = whole days. */
  start_time?: string | null;
  end_time?: string | null;
};

export type SpreadCalendar = {
  /** The task's calendar: its own, else the project's. Null = Mon–Fri less T&T holidays. */
  task?: WorkCalendar | null;
  /** True when `task` is the task's own calendar (decides the resource-day rule). */
  taskOwn?: boolean;
  /** The resource's own calendar, if any. */
  resource?: WorkCalendar | null;
  /** The task calendar's hours per day (8 when unset). */
  hoursPerDay?: number | null;
};

export type SpreadOptions = {
  /** A ready-made "does this resource work on this day" test (callers that cache calendars). */
  works?: (date: string) => boolean;
  /**
   * Hours worked on a day, from calendar working times (release H). Null or
   * absent: read from `calendar` (`assignmentHoursTest`), else every working
   * day is a standard day of hours per day.
   */
  hoursOn?: ((date: string) => number) | null;
  /**
   * The calendar a part-day task's times are read on (release I). Absent =
   * the task calendar in `calendar`.
   */
  timesCalendar?: WorkCalendar | null;
};

export type SpreadDay = {
  date: string;
  /** Regular hours. */
  hours: number;
  /** Planned overtime hours. */
  overtime: number;
  /** Load on the day, 1 = 100% (regular hours only). */
  units: number;
  /** A person typed this day. */
  edited: boolean;
  /**
   * Not a working day for this resource: the task sits wholly on days off
   * and the hours had nowhere else to go. Cost counts them; load does not.
   */
  offCalendar?: boolean;
};

export type AssignmentSpread = {
  /** Oldest first. Empty when the task has no dates. */
  days: SpreadDay[];
  /** Regular hours in total. */
  hours: number;
  overtime: number;
  /** hours + overtime. */
  work: number;
  /** True for the flat contour with no typed days and no overtime. */
  flat: boolean;
  /** Typed days fall outside the task's dates (or in a gap of a split) and were left out. */
  ignoredDays: number;
  /** The task has no start date: the work counts, but on no day. */
  undated: boolean;
};

const EPS = 1e-9;

function positive(n: number | null | undefined): number {
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0;
}

export function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Is `date` a day this resource works on this task? Resource and task
 * calendars both when both are set, else the one that is set, else the
 * project's (passed as `task`). Over-allocation's `workingDayTest` is the
 * same rule.
 */
export function assignmentDayTest(cal: SpreadCalendar | null | undefined): (date: string) => boolean {
  const res = cal?.resource ?? null;
  const task = cal?.task ?? null;
  if (res && task && cal?.taskOwn) {
    return (d) => isWorkingDay(d, res) && isWorkingDay(d, task);
  }
  if (res) return (d) => isWorkingDay(d, res);
  return (d) => isWorkingDay(d, task);
}

/**
 * Hours this resource works on a day, from calendar working times, by the
 * same rule as `assignmentDayTest`: both calendars (the shorter day) when
 * the task has its own, else the resource's, else the task's. Null when
 * none of them holds working times: every working day is then a standard
 * day of hours per day.
 */
export function assignmentHoursTest(cal: SpreadCalendar | null | undefined): ((date: string) => number) | null {
  const res = cal?.resource ?? null;
  const task = cal?.task ?? null;
  const hpd = positive(cal?.hoursPerDay) || DEFAULT_HOURS_PER_DAY;
  if (res && task && cal?.taskOwn) return bothCalendarsHoursOn(res, task, hpd);
  if (res) return calendarHoursOn(res);
  return calendarHoursOn(task);
}

/**
 * Each day's weight: its hours ÷ hours per day. Null when every day is a
 * standard day (no working times), so callers keep their day-based maths.
 * A day the calendar works with no hours (it can't happen with a
 * consistent calendar) counts as a standard day, so hours are never lost.
 */
function dayWeights(
  days: readonly string[],
  hoursOn: ((date: string) => number) | null | undefined,
  hoursPerDay: number
): number[] | null {
  if (!hoursOn) return null;
  return days.map((d) => {
    const h = hoursOn(d);
    return Number.isFinite(h) && h > 0 ? h / hoursPerDay : 1;
  });
}

/** Every calendar day from `start` to `finish` (a finish before the start reads as the start). */
export function spanDays(start: string, finish: string | null): string[] {
  const from = start.slice(0, 10);
  const end = (finish ?? start).slice(0, 10);
  const to = end < from ? from : end;
  const out: string[] = [];
  for (let cur = from, guard = 0; cur <= to && guard < 3660; cur = addDaysIso(cur, 1), guard++) {
    out.push(cur);
  }
  return out;
}

function inSegments(day: string, segments: readonly SpreadSegment[]): boolean {
  return segments.some((s) => day >= s.start.slice(0, 10) && day <= s.finish.slice(0, 10));
}

/**
 * The days an assignment's hours go on: working days in the span (inside
 * the segments of a split task). No working day → every day in the span.
 */
export function assignmentDays(
  task: SpreadTaskInput,
  works: (date: string) => boolean
): { span: string[]; working: string[]; offCalendar: boolean } {
  if (!task.start) return { span: [], working: [], offCalendar: false };
  let span = spanDays(task.start, task.finish);
  const segments = task.segments?.filter((s) => s.start && s.finish) ?? [];
  if (segments.length) {
    const inside = span.filter((d) => inSegments(d, segments));
    if (inside.length) span = inside;
  }
  const working = span.filter((d) => works(d));
  if (working.length) return { span, working, offCalendar: false };
  return { span, working: span.length ? span : [task.start.slice(0, 10)], offCalendar: true };
}

/**
 * The share (0–1) of its day's working minutes a part-day task works on its
 * first and last days, on the task's calendar. Null for a task without
 * times: every day is whole.
 */
export function partDayShares(
  task: SpreadTaskInput,
  calendar?: WorkCalendar | null,
  hoursPerDay?: number | null
): Map<string, number> | null {
  const st = normalizeTime(task.start_time);
  const et = task.finish ? normalizeTime(task.end_time) : null;
  if (!task.start || (!st && !et)) return null;
  const cal = calendar ?? null;
  const hpd = positive(hoursPerDay) || DEFAULT_HOURS_PER_DAY;
  const first = task.start.slice(0, 10);
  const last = (task.finish ?? task.start).slice(0, 10);
  const out = new Map<string, number>();
  const share = (date: string, from: string | null, to: string | null) => {
    const total = workMinutesOnDay(cal, date, hpd);
    if (total <= 0) return;
    const m = workMinutesBetween(cal, from ? `${date}T${from}` : date, to ? `${date}T${to}` : addDaysIso(date, 1), hpd);
    out.set(date, Math.max(0, Math.min(1, m / total)));
  };
  if (first === last) share(first, st, et);
  else {
    if (st) share(first, st, null);
    if (et && last > first) share(last, null, et);
  }
  return out.size ? out : null;
}

/** Typed days by date (the last one given for a date wins), hours made safe. */
function typedByDate(days: readonly DayHours[] | null | undefined): Map<string, { hours: number; overtime: number }> {
  const out = new Map<string, { hours: number; overtime: number }>();
  for (const d of days ?? []) {
    if (!d?.date || !/^\d{4}-\d{2}-\d{2}/.test(d.date)) continue;
    out.set(d.date.slice(0, 10), { hours: positive(d.hours), overtime: positive(d.overtime_hours) });
  }
  return out;
}

/** Hours on each day of one assignment. See the file comment for the rules. */
export function spreadAssignment(
  assignment: SpreadAssignmentInput,
  task: SpreadTaskInput,
  calendar?: SpreadCalendar | null,
  opts?: SpreadOptions
): AssignmentSpread {
  const hoursPerDay = positive(calendar?.hoursPerDay) || DEFAULT_HOURS_PER_DAY;
  const loadUnits = Number.isFinite(assignment.units) ? assignment.units : 1;
  const works = opts?.works ?? assignmentDayTest(calendar);
  const { span, working, offCalendar } = assignmentDays(task, works);
  // Working times: each day's hours ÷ hours per day. Null = all standard days.
  let dayW = offCalendar ? null : dayWeights(working, opts?.hoursOn ?? assignmentHoursTest(calendar), hoursPerDay);
  // Part days: the first and last days weigh only the share worked; load
  // on them stays hours ÷ the whole day (`capW`).
  let capW: number[] | null = null;
  const shares = offCalendar
    ? null
    : partDayShares(task, opts?.timesCalendar !== undefined ? opts.timesCalendar : (calendar?.task ?? null), hoursPerDay);
  if (shares && working.some((d) => shares.has(d))) {
    const base = dayW ?? working.map(() => 1);
    const part = working.map((d, i) => base[i]! * (shares.get(d) ?? 1));
    if (part.reduce((n, w) => n + w, 0) > EPS) {
      capW = base;
      dayW = part;
    }
  }
  const sumW = dayW ? dayW.reduce((n, w) => n + w, 0) : 0;
  const hasWork = assignment.work_hours != null && Number.isFinite(assignment.work_hours);
  const work = hasWork
    ? positive(assignment.work_hours)
    : (dayW ? sumW : Math.max(1, working.length)) * hoursPerDay * positive(assignment.units);
  const overtime = Math.min(positive(assignment.overtime_hours), work);
  const contour = contourOf(assignment.contour);
  const typed = typedByDate(assignment.days);

  if (!task.start) {
    return {
      days: [],
      hours: work - overtime,
      overtime,
      work,
      flat: contour === "flat" && !typed.size && !overtime,
      ignoredDays: typed.size,
      undated: true,
    };
  }

  const spanSet = new Set(span);
  let ignoredDays = 0;
  for (const date of typed.keys()) {
    if (!spanSet.has(date)) {
      typed.delete(date);
      ignoredDays += 1;
    }
  }

  // Flat, untouched: an even share (by each day's hours) and the assigned units every day.
  if (contour === "flat" && !typed.size && overtime === 0) {
    const share = work / working.length;
    return {
      days: working.map((date, i) =>
        offCalendar
          ? { date, hours: share, overtime: 0, units: 0, edited: false, offCalendar }
          : {
              date,
              hours: dayW ? (work * dayW[i]!) / sumW : share,
              overtime: 0,
              units: capW ? (loadUnits * dayW![i]!) / capW[i]! : loadUnits,
              edited: false,
            }
      ),
      hours: work,
      overtime: 0,
      work,
      flat: true,
      ignoredDays,
      undated: false,
    };
  }

  const shape = contourWeights(contour, working.length);
  const weights = dayW ? shape.map((w, i) => w * dayW[i]!) : shape;
  /** Hours that make a full day of load on working day `i`. */
  const fullDay = (i: number) => (capW ? hoursPerDay * capW[i]! : dayW ? hoursPerDay * dayW[i]! : hoursPerDay);
  const indexOf = new Map(working.map((d, i) => [d, i]));
  let typedHours = 0;
  let typedOvertime = 0;
  for (const t of typed.values()) {
    typedHours += t.hours;
    typedOvertime += t.overtime;
  }
  let freeWeight = 0;
  working.forEach((d, i) => {
    if (!typed.has(d)) freeWeight += weights[i]!;
  });
  const restRegular = Math.max(0, work - overtime - typedHours);
  const restOvertime = Math.max(0, overtime - typedOvertime);

  const byDate = new Map<string, SpreadDay>();
  working.forEach((date, i) => {
    if (typed.has(date)) return;
    const share = freeWeight > EPS ? weights[i]! / freeWeight : 0;
    const hours = restRegular * share;
    byDate.set(
      date,
      offCalendar
        ? { date, hours, overtime: restOvertime * share, units: 0, edited: false, offCalendar }
        : { date, hours, overtime: restOvertime * share, units: hours / fullDay(i), edited: false }
    );
  });
  for (const [date, t] of typed) {
    const i = indexOf.get(date);
    byDate.set(date, { date, hours: t.hours, overtime: t.overtime, units: t.hours / (i == null ? hoursPerDay : fullDay(i)), edited: true });
  }
  const days = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  let hours = 0;
  let ot = 0;
  for (const d of days) {
    hours += d.hours;
    ot += d.overtime;
  }
  return { days, hours, overtime: ot, work: hours + ot, flat: false, ignoredDays, undated: false };
}

/**
 * Working days a fixed-units or fixed-work task needs with these contours:
 * the hours stay, and the duration grows until no day is above the
 * assigned units (as in Microsoft Project). The longest assignment decides.
 * Null for fixed duration (its dates stay; the hours are reshaped inside
 * them) and when no assignment has units and hours.
 */
export function contourDuration(input: {
  type: EffortType | string | null | undefined;
  hoursPerDay?: number | null;
  assignments: readonly {
    units: number;
    work_hours?: number | null;
    contour?: Contour | string | null;
    /** Planned overtime: only regular hours need days. */
    overtime_hours?: number | null;
  }[];
}): number | null {
  if (effortTypeOf(input.type) === "fixed_duration") return null;
  const hpd = positive(input.hoursPerDay) || DEFAULT_HOURS_PER_DAY;
  let days: number | null = null;
  for (const a of input.assignments) {
    const regular = Math.max(0, positive(a.work_hours) - positive(a.overtime_hours));
    const need = contourDays(regular, positive(a.units), hpd, a.contour);
    if (need != null && positive(a.work_hours) > 0) days = Math.max(days ?? 0, need);
  }
  return days;
}

// ------------------------------------------------------------------ editing

/** Hours as people read them: 2 decimals, no float noise. */
export function roundHours(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * The assignment's new total after typing `edits` (date → hours): the
 * spread as it is, with those days replaced. Callers save it as
 * `work_hours`, so the spread of the saved row shows exactly what was typed
 * and every other day unchanged.
 */
export function totalAfterEdits(spread: AssignmentSpread, edits: ReadonlyMap<string, number>): number {
  let total = spread.overtime;
  const seen = new Set<string>();
  for (const d of spread.days) {
    total += edits.has(d.date) ? positive(edits.get(d.date)) : d.hours;
    seen.add(d.date);
  }
  for (const [date, h] of edits) if (!seen.has(date)) total += positive(h);
  return roundHours(total);
}

/**
 * Hours typed on an assignment row are the day's total, overtime included
 * (the row shows both). The day keeps its overtime, up to what was typed,
 * and the rest is regular hours. Date → { hours (regular), overtime }.
 * With no overtime planned this is the typed hours as they are.
 */
export function splitTypedHours(
  spread: AssignmentSpread,
  edits: ReadonlyMap<string, number>
): Map<string, { hours: number; overtime: number }> {
  const ot = new Map<string, number>();
  for (const d of spread.days) if (d.overtime > EPS) ot.set(d.date, d.overtime);
  const out = new Map<string, { hours: number; overtime: number }>();
  for (const [date, h] of edits) {
    const typed = positive(h);
    const overtime = roundHours(Math.min(typed, ot.get(date) ?? 0));
    out.set(date, { hours: roundHours(typed - overtime), overtime });
  }
  return out;
}

/**
 * Spread hours typed into a week or month cell over that period's days:
 * in proportion to what the days already hold, else evenly over the
 * period's working days. `days` are the period's days in order, with the
 * hours on each now and whether the resource works that day. Rounded to
 * 2 decimals; the last day takes the rounding so the period adds up.
 */
export function spreadPeriodEdit(
  days: readonly { date: string; hours: number; working: boolean }[],
  total: number
): Map<string, number> {
  const out = new Map<string, number>();
  const want = roundHours(positive(total));
  const current = days.reduce((n, d) => n + positive(d.hours), 0);
  const pool = current > EPS ? days.filter((d) => positive(d.hours) > EPS) : days.filter((d) => d.working);
  const targets = pool.length ? pool : days;
  if (!targets.length) return out;
  // Days dropped from the period get zero, so the period holds exactly
  // `total`; days off that hold nothing are left alone.
  for (const d of days) if (d.working || positive(d.hours) > EPS) out.set(d.date, 0);
  const weightOf = (d: { hours: number }) => (current > EPS ? positive(d.hours) / current : 1 / targets.length);
  let given = 0;
  targets.forEach((d, i) => {
    const h = i === targets.length - 1 ? roundHours(want - given) : roundHours(want * weightOf(d));
    out.set(d.date, Math.max(0, h));
    given += h;
  });
  return out;
}

/**
 * Turn per-day hours from a file (Project `<TimephasedData>`) into typed
 * days, keeping only what the contour would not give anyway.
 *
 * The days that follow the contour are the biggest group sharing one ratio
 * of hours to contour weight; the others become typed days. When every day
 * follows the contour, nothing is typed. For a flat contour, Project's own
 * flat pattern (full days with a short first or last day, from part-day
 * durations) also counts as following it.
 */
export function typedDaysFromTimephased(
  perDay: readonly { date: string; hours: number }[],
  input: { contour?: Contour | string | null; working: readonly string[] }
): DayHours[] {
  const hoursOn = new Map<string, number>();
  for (const d of perDay) {
    if (!d.date) continue;
    const k = d.date.slice(0, 10);
    hoursOn.set(k, (hoursOn.get(k) ?? 0) + positive(d.hours));
  }
  if (!hoursOn.size) return [];
  const working = [...input.working];
  const contour = contourOf(input.contour);
  const workingSet = new Set(working);
  const offDays = [...hoursOn.entries()].filter(([d, h]) => !workingSet.has(d) && h > EPS);
  const values = working.map((d) => hoursOn.get(d) ?? 0);

  if (contour === "flat" && !offDays.length && looksFlat(values)) return [];

  const weights = contourWeights(contour, working.length);
  const groups = new Map<string, string[]>();
  working.forEach((d, i) => {
    const w = weights[i]!;
    if (!(w > 0)) return;
    const key = (values[i]! / w).toFixed(4);
    const list = groups.get(key) ?? [];
    list.push(d);
    groups.set(key, list);
  });
  let best: string[] = [];
  let bestKey = "";
  for (const [key, list] of groups) {
    if (list.length > best.length || (list.length === best.length && Number(key) > Number(bestKey))) {
      best = list;
      bestKey = key;
    }
  }
  const follows = new Set(best);
  const out: DayHours[] = [];
  for (const d of working) {
    if (!follows.has(d)) out.push({ date: d, hours: roundHours(hoursOn.get(d) ?? 0) });
  }
  for (const [d, h] of offDays) out.push({ date: d, hours: roundHours(h) });
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Equal days, allowing a shorter first and last day. */
function looksFlat(values: readonly number[]): boolean {
  if (values.length <= 2) return values.every((v) => v > EPS) || values.every((v) => v <= EPS);
  const middle = values.slice(1, -1);
  const v = middle[0]!;
  if (!middle.every((x) => Math.abs(x - v) < 0.005)) return false;
  const first = values[0]!;
  const last = values[values.length - 1]!;
  return first > EPS && last > EPS && first <= v + 0.005 && last <= v + 0.005;
}
