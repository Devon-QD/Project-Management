/**
 * Effort-driven scheduling: how work, crew size and duration move together.
 *
 * Pure (no I/O, no stores), so the task drawer can preview a change before it
 * is saved, and later phases can build on it: resource levelling reads each
 * assignment's units per working day, and cost loading reads its hours.
 *
 * ## The model
 *
 *     work (hours) = duration (working days) × hours per day × units
 *
 * - **duration**: whole working days on the task's calendar. Tasks store
 *   date-only start and finish, so there are no part days.
 * - **hours per day**: the calendar's `hours_per_day` (8 when there is none).
 * - **units**: 1 = 100% = one full-time person or crew; 0.5 = half time;
 *   3 = three crews.
 *
 * Every assignment spans the whole task. Each assignment's hours are
 * duration × hours/day × its units, and the task's work is their sum. A
 * split task's duration is the working days inside its pieces
 * (lib/schedule/segments.ts): no work falls in its pauses. When a
 * duration has to be rounded up to a whole day, hours that the person typed
 * (or that the rule keeps) are not inflated; the crew just has some slack on
 * the last day.
 *
 * ## Task types: "When this changes, keep: …"
 *
 * | effort_type      | keep         | edit units → | edit hours → | edit duration → |
 * |------------------|--------------|--------------|--------------|-----------------|
 * | `fixed_duration` | duration     | hours        | units        | hours           |
 * | `fixed_units`    | crew size    | duration     | duration     | hours           |
 * | `fixed_work`     | total hours  | duration     | duration     | units           |
 *
 * This is Microsoft Project's table (Fixed Duration / Fixed Units / Fixed
 * Work), with plain words for the drawer.
 *
 * ## Effort-driven
 *
 * On: adding or removing a resource keeps the task's total hours and shares
 * them by units. More crew means a shorter task, or, when the duration is
 * kept, everyone works part-time. Off: each resource brings its own hours
 * and the duration does not move. Fixed work is always effort-driven.
 *
 * ## Overtime (Microsoft Project's Overtime Work)
 *
 * An assignment can plan overtime hours within its hours. Regular hours =
 * hours − overtime, and the duration comes from regular hours only, so
 * overtime shortens the task: by as many working days as the longest
 * assignment's regular hours no longer need (`overtimeDuration`). It does
 * this whatever the task type; a quantity-driven duration stays with the
 * quantity. Keeping the units and changing the duration gives each person
 * duration × hours per day × units regular hours plus their overtime. With
 * no overtime anywhere, every rule above is exactly as before.
 *
 * ## Working times (release H)
 *
 * When the task's calendar holds shift hours (lib/schedule/working-time.ts)
 * the state carries a `clock`: the task's start and calendar. Each working
 * day then counts its own hours instead of hours per day, so on an 8-hour
 * calendar with a half-day Friday a Monday-to-Friday task at 100% is
 * 4 × 8 + 4 = 36 hours, and 36 hours at 100% from a Monday take 5 working
 * days. Shaped contours still size their days on hours per day. Without a
 * clock (a calendar with no working times) every rule is exactly as before.
 *
 * ## Quantity-driven duration (Microsoft Project has no equivalent)
 *
 * With a planned quantity and a production rate (quantity per working day at
 * 100% crew), duration = quantity ÷ (rate × total units), rounded up to whole
 * working days, and the hours follow. While it is set it decides the
 * duration, whatever the task type.
 */
import { contourCapacity, contourDays, contourOf, contourWeights } from "@/lib/schedule/contours";
import {
  finishForWorkDays,
  normalizeSegments,
  segmentDayTest,
  segmentWorkDays,
  type TaskSegment,
} from "@/lib/schedule/segments";
import { calendarHoursOn, hasWorkingTimes, type TimedWorkCalendar } from "@/lib/schedule/working-time";
import { countWorkingDays, isWorkingDay, type WorkCalendar } from "@/lib/working-days";
import { projectCalendarOf } from "@/lib/schedule/elapsed";

export const EFFORT_TYPES = ["fixed_duration", "fixed_units", "fixed_work"] as const;
export type EffortType = (typeof EFFORT_TYPES)[number];

/** Null / unknown `tasks.effort_type` reads as this. */
export const DEFAULT_EFFORT_TYPE: EffortType = "fixed_duration";
export const DEFAULT_HOURS_PER_DAY = 8;

/** "When this changes, keep: …" in the drawer. */
export const EFFORT_KEEP_LABEL: Record<EffortType, string> = {
  fixed_duration: "Duration",
  fixed_units: "Crew size",
  fixed_work: "Total hours",
};

/** One line under the choice, saying what moves instead. */
export const EFFORT_KEEP_HINT: Record<EffortType, string> = {
  fixed_duration: "The finish date stays put. Hours or crew size change instead.",
  fixed_units: "Everyone stays at the same %. The duration follows the hours.",
  fixed_work: "The job needs the same hours. More crew finishes sooner.",
};

/** Microsoft Project XML `<Type>`: 0 Fixed Units, 1 Fixed Duration, 2 Fixed Work. */
const MSP_TYPE: Record<EffortType, number> = {
  fixed_units: 0,
  fixed_duration: 1,
  fixed_work: 2,
};

export function effortTypeToMsp(type: EffortType | null | undefined): number {
  return MSP_TYPE[effortTypeOf(type)];
}

export function effortTypeFromMsp(raw: number | null | undefined): EffortType | null {
  if (raw == null || !Number.isFinite(raw)) return null;
  return EFFORT_TYPES.find((t) => MSP_TYPE[t] === raw) ?? null;
}

export function effortTypeOf(raw: unknown): EffortType {
  return (EFFORT_TYPES as readonly unknown[]).includes(raw)
    ? (raw as EffortType)
    : DEFAULT_EFFORT_TYPE;
}

export type EffortAssignment = {
  resource_id: string;
  /** 1 = 100%. */
  units: number;
  work_hours: number;
  /** Work contour (flat when unset). Shaped contours need more days at the same units. */
  contour?: string | null;
  /** Planned overtime within `work_hours` (absent = none). */
  overtime_hours?: number;
};

export type EffortQuantity = {
  /** `tasks.qty_planned`. */
  planned: number;
  /** `tasks.production_rate`: quantity per working day at 100% crew. */
  ratePerDay: number;
};

/**
 * Where a task's working days and their hours come from, when its calendar
 * holds working times (release H). Plain data, so the drawer's state can be
 * kept and compared like any other.
 */
export type EffortClock = {
  /** The task's start, YYYY-MM-DD: day 1 of its duration. */
  start: string;
  /** The task's calendar, with its working times. */
  calendar: TimedWorkCalendar;
  /** A split task's pieces: its working days are the days inside them. */
  segments?: readonly TaskSegment[] | null;
};

/** The clock for a task, or null when its calendar has no working times (the day-based rules apply). */
export function effortClock(
  start: string | null | undefined,
  calendar: WorkCalendar | TimedWorkCalendar | null | undefined,
  segments?: readonly TaskSegment[] | null
): EffortClock | null {
  if (!start || !/^\d{4}-\d{2}-\d{2}/.test(start) || !hasWorkingTimes(calendar)) return null;
  return { start: start.slice(0, 10), calendar, ...(segments?.length ? { segments } : {}) };
}

const CLOCK_GUARD = 3660;

/**
 * Walk the task's working days from its start, giving each day's weight
 * (its hours ÷ hours per day) until `visit` says stop. A split task works
 * only inside its pieces, and after the last one (that piece grows).
 */
function walkClock(clock: EffortClock, hoursPerDay: number, visit: (weight: number) => boolean): void {
  const works = segmentDayTest(clock.calendar);
  const pieces = normalizeSegments(clock.segments, works);
  const lastFinish = pieces.length ? pieces[pieces.length - 1]!.finish : null;
  const hoursOn = calendarHoursOn(clock.calendar);
  let cur = clock.start;
  for (let g = 0; g < CLOCK_GUARD; g++, cur = addDays(cur, 1)) {
    if (!works(cur)) continue;
    if (lastFinish && cur <= lastFinish && !pieces.some((p) => cur >= p.start && cur <= p.finish)) continue;
    const h = hoursOn ? hoursOn(cur) : hoursPerDay;
    if (visit(h > 0 ? h / hoursPerDay : 1)) return;
  }
}

/**
 * Standard days' worth of hours in the task's first `days` working days:
 * `days` itself without a clock. Days past the walk's guard count as
 * standard days.
 */
function capacityDays(clock: EffortClock | null | undefined, hoursPerDay: number, days: number): number {
  if (!clock) return days;
  const n = Math.max(0, Math.floor(days));
  if (!n) return 0;
  let sum = 0;
  let k = 0;
  walkClock(clock, positive(hoursPerDay) || DEFAULT_HOURS_PER_DAY, (w) => {
    sum += w;
    k += 1;
    return k >= n;
  });
  return sum + (n - k);
}

/**
 * Fewest working days from the start that hold `target` standard days'
 * worth of hours (at least 1): `wholeWorkingDays(target)` without a clock.
 */
function daysForCapacity(clock: EffortClock | null | undefined, hoursPerDay: number, target: number): number {
  if (!clock) return wholeWorkingDays(target);
  if (!Number.isFinite(target) || target <= 0) return 1;
  let sum = 0;
  let k = 0;
  walkClock(clock, positive(hoursPerDay) || DEFAULT_HOURS_PER_DAY, (w) => {
    sum += w;
    k += 1;
    return sum >= target - 1e-6;
  });
  if (sum < target - 1e-6) k += Math.ceil(target - sum - 1e-6);
  return Math.max(1, k);
}

/**
 * contourDays, with a clock's day hours (release H; contours since 1.25).
 * Flat: the fewest days that hold the hours. A contour: the fewest days
 * whose peak day is at most the units, where each day's share is its
 * contour weight × its own hours, as timephased.ts spreads it.
 */
function contourDaysOn(
  clock: EffortClock | null | undefined,
  hours: number,
  units: number,
  hoursPerDay: number,
  contour: string | null | undefined
): number | null {
  if (!clock) return contourDays(hours, units, hoursPerDay, contour);
  if (!(units > 0) || !(hoursPerDay > 0) || !Number.isFinite(units) || !Number.isFinite(hoursPerDay)) return null;
  const work = Number.isFinite(hours) && hours > 0 ? hours : 0;
  const c = contourOf(contour);
  if (c === "flat" || work === 0) return daysForCapacity(clock, hoursPerDay, work / (units * hoursPerDay));
  // Day weights (hours ÷ hours per day) of the task's working days, as far as needed.
  const plain = contourDays(work, units, hoursPerDay, c) ?? 1;
  const limit = Math.min(3660, plain * 3 + 10);
  const dayW: number[] = [];
  walkClock(clock, hoursPerDay, (w) => {
    dayW.push(w);
    return dayW.length >= limit;
  });
  // load_i = work × shape_i ÷ (hpd × Σ shape_j × dayW_j): the peak is at the largest shape.
  for (let n = 1; n <= dayW.length; n++) {
    const shape = contourWeights(c, n);
    let sum = 0;
    for (let i = 0; i < n; i++) sum += shape[i]! * dayW[i]!;
    const peak = Math.max(...shape);
    if (sum > 0 && (work * peak) / (sum * hoursPerDay) <= units * (1 + 1e-6)) return n;
  }
  return Math.max(plain, dayW.length);
}

export type EffortState = {
  type: EffortType;
  effortDriven: boolean;
  /** Whole working days, at least 1. */
  durationDays: number;
  hoursPerDay: number;
  /** Task total. Equals the sum of assignment hours whenever there are assignments. */
  workHours: number;
  assignments: EffortAssignment[];
  /** Set only when both quantity and rate are above zero. */
  quantity: EffortQuantity | null;
  /** The task's day hours, when its calendar has working times (absent = day-based). */
  clock?: EffortClock | null;
};

export type EffortEdit =
  | { kind: "duration"; durationDays: number }
  | { kind: "units"; resourceId: string; units: number }
  | { kind: "work"; resourceId: string; workHours: number }
  | { kind: "totalWork"; workHours: number }
  | { kind: "add"; resourceId: string; units?: number }
  | { kind: "remove"; resourceId: string }
  | { kind: "overtime"; resourceId: string; overtimeHours: number }
  | { kind: "type"; type: EffortType }
  | { kind: "effortDriven"; on: boolean }
  | { kind: "quantity"; planned: number | null; ratePerDay: number | null };

function positive(n: number | null | undefined): number {
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0;
}

const round = (n: number, dp: number) => {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
};

/** Round up to whole working days (at least 1), ignoring float noise. */
export function wholeWorkingDays(days: number): number {
  if (!Number.isFinite(days) || days <= 0) return 1;
  return Math.max(1, Math.ceil(days - 1e-6));
}

/** work = duration × hours per day × units. */
export function workHoursFor(durationDays: number, hoursPerDay: number, units: number): number {
  return positive(durationDays) * positive(hoursPerDay) * positive(units);
}

export function totalUnits(list: readonly { units: number }[]): number {
  return list.reduce((n, a) => n + positive(a.units), 0);
}

export function totalWork(list: readonly { work_hours: number }[]): number {
  return list.reduce((n, a) => n + positive(a.work_hours), 0);
}

/** Regular hours: the hours less planned overtime (never below 0). */
export function regularHours(a: { work_hours?: number | null; overtime_hours?: number | null }): number {
  return Math.max(0, positive(a.work_hours) - positive(a.overtime_hours));
}

/** Planned overtime on these assignments. */
export function totalOvertime(list: readonly { overtime_hours?: number | null }[]): number {
  return list.reduce((n, a) => n + positive(a.overtime_hours), 0);
}

/**
 * Working days the longest assignment needs for its regular hours at its
 * units, under its contour. 0 when no assignment has both units and hours.
 */
export function regularDaysNeeded(
  list: readonly { units: number; work_hours?: number | null; overtime_hours?: number | null; contour?: string | null }[],
  hoursPerDay: number,
  clock?: EffortClock | null
): number {
  let days = 0;
  for (const a of list) {
    if (!(positive(a.work_hours) > 0)) continue;
    const need = contourDaysOn(clock, regularHours(a), positive(a.units), positive(hoursPerDay) || DEFAULT_HOURS_PER_DAY, a.contour);
    if (need != null) days = Math.max(days, need);
  }
  return days;
}

/**
 * The duration after planned overtime changes: it moves by as many working
 * days as the longest assignment's regular hours gained or lost, so a task
 * whose crew has spare time keeps that slack. At least 1 day.
 */
export function overtimeDuration(input: {
  durationDays: number;
  hoursPerDay: number;
  before: Parameters<typeof regularDaysNeeded>[0];
  after: Parameters<typeof regularDaysNeeded>[0];
  /** The task's day hours (working times); absent = hours per day every day. */
  clock?: EffortClock | null;
}): number {
  const days = wholeWorkingDays(input.durationDays);
  const before = regularDaysNeeded(input.before, input.hoursPerDay, input.clock);
  const after = regularDaysNeeded(input.after, input.hoursPerDay, input.clock);
  if (!before || !after) return days;
  return Math.max(1, days + after - before);
}

/**
 * Most overtime an assignment can take and still fit `days` working days:
 * hours − what `days` days hold at its units under its contour. 0 when it
 * already fits.
 */
export function overtimeToFit(
  a: { units: number; work_hours?: number | null; contour?: string | null },
  days: number,
  hoursPerDay: number,
  /** The task's day hours (working times): a flat assignment's days hold their own hours. */
  clock?: EffortClock | null
): number {
  const hpd = positive(hoursPerDay) || DEFAULT_HOURS_PER_DAY;
  const fits =
    clock && contourOf(a.contour) === "flat"
      ? capacityDays(clock, hpd, days) * positive(a.units) * hpd
      : contourCapacity(days, positive(a.units), hpd, a.contour);
  return Math.max(0, positive(a.work_hours) - fits);
}

/**
 * Duration from quantity: qty ÷ (rate × units), rounded up to whole working
 * days. No crew (units 0) counts as one full crew, which is what the rate is
 * quoted for. Null when quantity or rate is missing.
 */
export function quantityDurationDays(
  qtyPlanned: number | null | undefined,
  productionRate: number | null | undefined,
  units = 1
): number | null {
  const qty = positive(qtyPlanned);
  const rate = positive(productionRate);
  if (!qty || !rate) return null;
  return wholeWorkingDays(qty / (rate * (positive(units) || 1)));
}

/** Fixed work always shares its hours; the other types only when switched on. */
export function isEffortDriven(state: Pick<EffortState, "type" | "effortDriven">): boolean {
  return state.type === "fixed_work" || state.effortDriven;
}

function toQuantity(planned: number | null | undefined, rate: number | null | undefined) {
  return positive(planned) && positive(rate)
    ? { planned: positive(planned), ratePerDay: positive(rate) }
    : null;
}

/**
 * Build the state for a stored task. Assignments saved before hours were
 * tracked (null `work_hours`) get duration × hours/day × units.
 */
export function seedEffortState(input: {
  type?: string | null;
  effortDriven?: boolean | null;
  durationDays: number;
  hoursPerDay?: number | null;
  workHours?: number | null;
  assignments: readonly {
    resource_id: string;
    units: number;
    work_hours?: number | null;
    contour?: string | null;
    overtime_hours?: number | null;
  }[];
  qtyPlanned?: number | null;
  productionRate?: number | null;
  /** The task's day hours when its calendar has working times (`effortClock`). */
  clock?: EffortClock | null;
}): EffortState {
  const durationDays = wholeWorkingDays(input.durationDays);
  const hoursPerDay = positive(input.hoursPerDay) || DEFAULT_HOURS_PER_DAY;
  const clock = input.clock ?? null;
  const capacity = capacityDays(clock, hoursPerDay, durationDays);
  const assignments = input.assignments.map((a) => {
    const units = positive(a.units);
    return {
      resource_id: a.resource_id,
      units,
      work_hours:
        a.work_hours != null && Number.isFinite(a.work_hours)
          ? positive(a.work_hours)
          : workHoursFor(capacity, hoursPerDay, units),
      ...(a.contour && contourOf(a.contour) !== "flat" ? { contour: contourOf(a.contour) } : {}),
      ...(positive(a.overtime_hours) ? { overtime_hours: positive(a.overtime_hours) } : {}),
    };
  });
  return tidy({
    type: effortTypeOf(input.type),
    effortDriven: Boolean(input.effortDriven),
    durationDays,
    hoursPerDay,
    workHours: positive(input.workHours),
    assignments,
    quantity: toQuantity(input.qtyPlanned, input.productionRate),
    ...(clock ? { clock } : {}),
  });
}

function clone(state: EffortState): EffortState {
  return {
    type: effortTypeOf(state.type),
    effortDriven: Boolean(state.effortDriven),
    durationDays: wholeWorkingDays(state.durationDays),
    hoursPerDay: positive(state.hoursPerDay) || DEFAULT_HOURS_PER_DAY,
    workHours: positive(state.workHours),
    assignments: state.assignments.map((a) => ({
      resource_id: a.resource_id,
      units: positive(a.units),
      work_hours: positive(a.work_hours),
      ...(a.contour ? { contour: a.contour } : {}),
      ...(positive(a.overtime_hours) ? { overtime_hours: positive(a.overtime_hours) } : {}),
    })),
    quantity: state.quantity ? toQuantity(state.quantity.planned, state.quantity.ratePerDay) : null,
    ...(state.clock ? { clock: state.clock } : {}),
  };
}

/** Standard days' worth of hours in `days` working days of this task (`days` without working times). */
const cap = (s: EffortState, days: number) => capacityDays(s.clock, s.hoursPerDay, days);

/** Fewest working days holding `target` standard days of hours (`wholeWorkingDays` without working times). */
const daysFor = (s: EffortState, target: number) => daysForCapacity(s.clock, s.hoursPerDay, target);

/** Keep the units; each assignment's hours follow the duration (plus its overtime). */
function hoursFromUnits(s: EffortState) {
  for (const a of s.assignments) {
    a.work_hours = workHoursFor(cap(s, s.durationDays), s.hoursPerDay, a.units) + positive(a.overtime_hours);
  }
}

/** Any planned overtime on the task: the overtime-aware rules apply. */
const hasOvertime = (s: EffortState) => s.assignments.some((a) => positive(a.overtime_hours) > 0);

/** Overtime can't be more than the hours. */
function capOvertime(s: EffortState) {
  for (const a of s.assignments) {
    if (positive(a.overtime_hours) > a.work_hours) a.overtime_hours = positive(a.work_hours);
  }
}

const shaped = (s: EffortState) => s.assignments.some((a) => contourOf(a.contour) !== "flat");

/** Days the longest assignment needs at its units under its contour. */
function contouredDays(s: EffortState): number {
  let days = 1;
  for (const a of s.assignments) {
    const need = contourDaysOn(s.clock, regularHours(a), a.units, s.hoursPerDay, a.contour);
    if (need != null) days = Math.max(days, need);
  }
  return days;
}

/** Keep `work`; share it by units and let the duration follow. Needs units > 0. */
function shareWork(s: EffortState, work: number) {
  const units = totalUnits(s.assignments);
  s.durationDays = daysFor(s, work / (s.hoursPerDay * units));
  for (const a of s.assignments) a.work_hours = (work * a.units) / units;
  if (hasOvertime(s)) {
    // Regular hours decide: the longest assignment's regular days.
    capOvertime(s);
    s.durationDays = Math.max(1, regularDaysNeeded(s.assignments, s.hoursPerDay, s.clock));
  } else if (shaped(s)) s.durationDays = contouredDays(s);
}

/** Keep the duration and `work`; scale everyone's units to fit. */
function fitUnits(s: EffortState, work: number) {
  const units = totalUnits(s.assignments);
  const regular = hasOvertime(s) ? Math.max(0, work - totalOvertime(s.assignments)) : work;
  const target = regular / (cap(s, s.durationDays) * s.hoursPerDay);
  const n = s.assignments.length;
  for (const a of s.assignments) {
    a.units = units > 0 ? (a.units * target) / units : target / n;
  }
  hoursFromUnits(s);
}

function followQuantity(s: EffortState) {
  if (!s.quantity) return;
  const days = quantityDurationDays(
    s.quantity.planned,
    s.quantity.ratePerDay,
    totalUnits(s.assignments) || 1
  );
  if (days == null) return;
  s.durationDays = days;
  hoursFromUnits(s);
}

function tidy(s: EffortState): EffortState {
  for (const a of s.assignments) {
    a.units = round(a.units, 4);
    a.work_hours = round(a.work_hours, 2);
    if (a.overtime_hours !== undefined) {
      const ot = round(Math.min(positive(a.overtime_hours), a.work_hours), 2);
      if (ot > 0) a.overtime_hours = ot;
      else delete a.overtime_hours;
    }
  }
  s.workHours = round(s.assignments.length ? totalWork(s.assignments) : s.workHours, 2);
  return s;
}

/**
 * Apply one edit and recompute the rest per the task type. Returns a new
 * state; the input is not changed. Unknown resources and duplicate adds are
 * ignored.
 */
export function applyEffortEdit(state: EffortState, edit: EffortEdit): EffortState {
  const s = clone(state);
  const list = s.assignments;
  const hours = s.hoursPerDay;
  const work = list.length ? totalWork(list) : s.workHours;
  const byQuantity = Boolean(s.quantity);

  switch (edit.kind) {
    case "type":
      s.type = effortTypeOf(edit.type);
      return tidy(s);
    case "effortDriven":
      s.effortDriven = edit.on;
      return tidy(s);
    case "quantity":
      s.quantity = toQuantity(edit.planned, edit.ratePerDay);
      break;
    case "duration": {
      if (byQuantity) break;
      const days = wholeWorkingDays(edit.durationDays);
      if (!list.length) {
        // No crew yet: an implied crew keeps its size, unless hours are kept.
        s.workHours = s.type === "fixed_work" ? work : (work * cap(s, days)) / cap(s, s.durationDays);
        s.durationDays = days;
      } else if (s.type === "fixed_work" && work > 0) {
        s.durationDays = days;
        fitUnits(s, work);
      } else {
        s.durationDays = days;
        hoursFromUnits(s);
      }
      break;
    }
    case "units": {
      const a = list.find((x) => x.resource_id === edit.resourceId);
      if (!a) break;
      a.units = positive(edit.units);
      const ot = positive(a.overtime_hours);
      if (s.type === "fixed_duration" || byQuantity) {
        a.work_hours = workHoursFor(cap(s, s.durationDays), hours, a.units) + ot;
      } else if (work > 0 && totalUnits(list) > 0) {
        shareWork(s, work);
      } else {
        a.work_hours = workHoursFor(cap(s, s.durationDays), hours, a.units) + ot;
      }
      break;
    }
    case "work": {
      const a = list.find((x) => x.resource_id === edit.resourceId);
      if (!a) break;
      a.work_hours = positive(edit.workHours);
      if (!hasOvertime(s)) {
        if (s.type === "fixed_duration" || byQuantity || a.units <= 0) {
          a.units = a.work_hours / (cap(s, s.durationDays) * hours);
        } else {
          s.durationDays = daysFor(s, a.work_hours / (hours * a.units));
          for (const b of list) {
            if (b !== a) b.work_hours = (a.work_hours * b.units) / a.units;
          }
          if (shaped(s)) s.durationDays = contouredDays(s);
        }
        break;
      }
      // With overtime, regular hours decide the units or the duration.
      capOvertime(s);
      const regular = regularHours(a);
      if (s.type === "fixed_duration" || byQuantity || a.units <= 0) {
        a.units = regular / (cap(s, s.durationDays) * hours);
      } else {
        s.durationDays = daysFor(s, regular / (hours * a.units));
        for (const b of list) {
          if (b !== a) b.work_hours = (regular * b.units) / a.units + positive(b.overtime_hours);
        }
        if (shaped(s)) s.durationDays = contouredDays(s);
      }
      break;
    }
    case "totalWork": {
      if (byQuantity) break;
      const next = positive(edit.workHours);
      if (!list.length) {
        s.workHours = next;
      } else if (s.type === "fixed_duration" || totalUnits(list) <= 0) {
        fitUnits(s, next);
      } else {
        shareWork(s, next);
      }
      break;
    }
    case "add": {
      if (list.some((a) => a.resource_id === edit.resourceId)) break;
      const units = edit.units == null ? 1 : positive(edit.units);
      const shares =
        isEffortDriven(s) &&
        work > 0 &&
        !byQuantity &&
        (list.length > 0 || s.type === "fixed_work");
      list.push({ resource_id: edit.resourceId, units, work_hours: 0 });
      if (shares && totalUnits(list) > 0) {
        if (s.type === "fixed_duration") fitUnits(s, work);
        else shareWork(s, work);
      } else {
        list[list.length - 1]!.work_hours = workHoursFor(cap(s, s.durationDays), hours, units);
      }
      break;
    }
    case "remove": {
      const idx = list.findIndex((a) => a.resource_id === edit.resourceId);
      if (idx < 0) break;
      list.splice(idx, 1);
      const shares = isEffortDriven(s) && work > 0 && !byQuantity && totalUnits(list) > 0;
      if (shares) {
        if (s.type === "fixed_duration") fitUnits(s, work);
        else shareWork(s, work);
      } else if (!list.length) {
        // The job still needs its hours when they are shared; otherwise they left with the crew.
        s.workHours = isEffortDriven(s) ? work : 0;
      }
      break;
    }
    case "overtime": {
      const a = list.find((x) => x.resource_id === edit.resourceId);
      if (!a) break;
      const before = list.map((x) => ({ ...x }));
      const ot = Math.min(positive(edit.overtimeHours), positive(a.work_hours));
      if (ot > 0) a.overtime_hours = ot;
      else delete a.overtime_hours;
      if (!byQuantity) {
        s.durationDays = overtimeDuration({
          durationDays: s.durationDays,
          hoursPerDay: hours,
          before,
          after: list,
          clock: s.clock,
        });
      }
      break;
    }
  }

  followQuantity(s);
  return tidy(s);
}

/** True when the edit moved anything that is saved. */
export function effortChanged(a: EffortState, b: EffortState): boolean {
  if (
    a.type !== b.type ||
    a.effortDriven !== b.effortDriven ||
    a.durationDays !== b.durationDays ||
    a.workHours !== b.workHours ||
    a.assignments.length !== b.assignments.length
  ) {
    return true;
  }
  return a.assignments.some((x, i) => {
    const y = b.assignments[i]!;
    return (
      x.resource_id !== y.resource_id ||
      x.units !== y.units ||
      x.work_hours !== y.work_hours ||
      positive(x.overtime_hours) !== positive(y.overtime_hours)
    );
  });
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Default reason for the audited date change a resource edit causes. */
export function effortChangeReason(before: EffortState, after: EffortState): string {
  const otBefore = round(totalOvertime(before.assignments), 2);
  const otAfter = round(totalOvertime(after.assignments), 2);
  const why = after.quantity
    ? "duration from quantity"
    : otBefore !== otAfter && before.assignments.length === after.assignments.length
      ? "regular hours decide the duration"
      : `keep ${EFFORT_KEEP_LABEL[after.type].toLowerCase()}`;
  const crew =
    before.assignments.length !== after.assignments.length
      ? `Crew ${before.assignments.length} → ${after.assignments.length}`
      : otBefore !== otAfter
        ? `Overtime ${otBefore} h → ${otAfter} h`
        : "Resources changed";
  return `${crew} (${why}): ${plural(before.durationDays, "working day")} → ${plural(after.durationDays, "working day")}`;
}

// ---------------------------------------------------------------- calendar

function addDays(iso: string, days: number) {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Whole working days from start to finish, both included (at least 1).
 * No calendar = Monday–Friday less T&T fixed holidays (lib/working-days).
 * A split task (`segments`, two or more pieces) counts only the days inside
 * its pieces: its duration is working days of work, not its span.
 */
export function workingDurationDays(
  start: string | null | undefined,
  end: string | null | undefined,
  calendar?: WorkCalendar | null,
  segments?: readonly TaskSegment[] | null
): number {
  if (!start) return 1;
  const pieces = normalizeSegments(segments, segmentDayTest(calendar));
  if (pieces.length) return Math.max(1, segmentWorkDays(pieces, segmentDayTest(calendar)));
  return Math.max(1, countWorkingDays(start.slice(0, 10), (end ?? start).slice(0, 10), calendar));
}

/**
 * Finish date for a task of `durationDays` working days starting on `start`
 * (the start counts as day 1 when it is a working day). A calendar with no
 * working days falls back to calendar days. A split task counts the days
 * inside its pieces; past the last piece, that piece grows.
 */
export function finishFromDuration(
  start: string,
  durationDays: number,
  calendar?: WorkCalendar | null,
  segments?: readonly TaskSegment[] | null
): string {
  const pieces = normalizeSegments(segments, segmentDayTest(calendar));
  if (pieces.length) {
    const f = finishForWorkDays(pieces, durationDays, segmentDayTest(calendar));
    if (f) return f;
  }
  const days = wholeWorkingDays(durationDays);
  let cur = start.slice(0, 10);
  let count = isWorkingDay(cur, calendar) ? 1 : 0;
  for (let guard = 0; count < days && guard < 3660; guard++) {
    cur = addDays(cur, 1);
    if (isWorkingDay(cur, calendar)) count += 1;
  }
  return count < days ? addDays(start, days - 1) : cur;
}

/** The task's own calendar row, else the project calendar, else the first one. */
export function pickTaskCalendar<T extends { id: string; is_project_calendar: boolean }>(
  calendars: readonly T[],
  calendarId: string | null | undefined
): T | null {
  return (
    (calendarId ? calendars.find((c) => c.id === calendarId) : undefined) ??
    projectCalendarOf(calendars)
  );
}
