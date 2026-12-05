/**
 * Working days for ProjDateDiff / ProjDateAdd / ProjDateSub: the project
 * calendar as a counted axis over day numbers, built lazily and grown as
 * dates need it, so 8,000 rows cost a few array reads each.
 */
import { isWorkingDay, type WorkCalendar } from "@/lib/working-days";
import { FormulaError, isoFromDay } from "@/lib/formula/values";

/** 1900-01-01 … 2200-12-31: dates outside are an error, not a huge array. */
const MIN_DAY = -25567;
const MAX_DAY = 84005;

export type WorkAxis = {
  /** Working days in [anchor, day) (negative before the anchor). Any fixed anchor: only differences matter. */
  index(day: number): number;
  /** The day of the working day numbered `index` on this axis. */
  at(index: number): number;
  isWorking(day: number): boolean;
};

export function workingTest(calendar: WorkCalendar | null | undefined): (day: number) => boolean {
  if (calendar && calendar.weekdays.length === 7) {
    const ex = new Map<number, boolean>();
    for (const e of calendar.exceptions) {
      const t = Date.parse(`${e.date.slice(0, 10)}T00:00:00Z`);
      if (Number.isFinite(t)) ex.set(Math.round(t / 86_400_000), e.working);
    }
    const wd = calendar.weekdays.map(Boolean);
    return (day) => {
      const e = ex.get(day);
      if (e !== undefined) return e;
      // 1970-01-01 (day 0) was a Thursday (4).
      return wd[(((day + 4) % 7) + 7) % 7]!;
    };
  }
  return (day) => isWorkingDay(isoFromDay(day), null);
}

function checkDay(day: number) {
  if (day < MIN_DAY || day > MAX_DAY) {
    throw new FormulaError(`${isoFromDay(Math.max(MIN_DAY - 1, Math.min(MAX_DAY + 1, day)))} is outside the years 1900–2200.`);
  }
}

export function workAxis(isWorking: (day: number) => boolean, around: number): WorkAxis {
  let lo = Math.max(MIN_DAY, around - 800);
  let hi = Math.min(MAX_DAY + 1, around + 800);
  /** prefix[i] = working days in [lo, lo + i), offset so index(anchor) = 0. */
  let prefix: Int32Array = new Int32Array(0);
  let indexAtLo = 0;
  let workDays: number[] = [];
  const build = (newLo: number, newHi: number) => {
    // index(newLo) relative to the old anchor: subtract working days in [newLo, lo).
    let shift = 0;
    for (let d = newLo; d < lo; d++) if (isWorking(d)) shift += 1;
    const next = new Int32Array(newHi - newLo + 1);
    let acc = 0;
    workDays = [];
    for (let d = newLo; d < newHi; d++) {
      next[d - newLo] = acc;
      if (isWorking(d)) {
        workDays.push(d);
        acc += 1;
      }
    }
    next[newHi - newLo] = acc;
    indexAtLo = prefix.length ? indexAtLo - shift : 0;
    prefix = next;
    lo = newLo;
    hi = newHi;
  };
  build(lo, hi);
  const grow = (day: number) => {
    checkDay(day);
    const span = hi - lo;
    const newLo = day < lo ? Math.max(MIN_DAY, Math.min(day - 400, lo - span)) : lo;
    const newHi = day >= hi ? Math.min(MAX_DAY + 1, Math.max(day + 400, hi + span)) : hi;
    build(newLo, newHi);
  };
  const index = (day: number): number => {
    if (day < lo || day > hi) grow(day);
    return indexAtLo + prefix[day - lo]!;
  };
  const at = (k: number): number => {
    for (let guard = 0; guard < 64; guard++) {
      const j = k - indexAtLo;
      if (j >= 0 && j < workDays.length) return workDays[j]!;
      if (j < 0) {
        if (lo <= MIN_DAY) break;
        grow(lo - Math.max(400, -j * 2));
      } else {
        if (hi > MAX_DAY) break;
        grow(hi + Math.max(400, (j - workDays.length + 1) * 2));
      }
    }
    throw new FormulaError("That many working days goes past the year 2200.");
  };
  return { index, at, isWorking };
}
