/* eslint-disable */
// Test oracle: src/lib/working-days.ts exactly as it was at 1.24.1 (2728d08),
// before the calendar index. calendar-index-engines.test.ts runs every
// calendar-dependent engine on this and on the current module and requires
// identical answers. Do not edit or import outside tests.

/**
 * Trinidad & Tobago–oriented working-day calendar (Mon–Fri).
 * Fixed public holidays for planning estimates (not a full statutory calendar).
 * An imported project calendar (weekdays + exceptions) overrides this when given.
 */

/** Fixed public holidays (MM-DD) with their names. */
const FIXED_HOLIDAY_NAMES = new Map<string, string>([
  ["01-01", "New Year's Day"],
  ["03-30", "Spiritual Baptist Liberation Day"], // approx placeholder
  ["05-30", "Indian Arrival Day"],
  ["06-19", "Labour Day"],
  ["08-01", "Emancipation Day"],
  ["08-31", "Independence Day"],
  ["09-24", "Republic Day"],
  ["12-25", "Christmas Day"],
  ["12-26", "Boxing Day"],
]);
const FIXED_HOLIDAYS = new Set(FIXED_HOLIDAY_NAMES.keys());

/** Sunday = 0 … Saturday = 6. Exceptions win over weekdays. */
export type WorkCalendar = {
  weekdays: boolean[];
  exceptions: { date: string; working: boolean }[];
};

/**
 * A stored schedule calendar row (`schedule_calendars`: weekday rows with
 * 0 = Sunday, plus dated exceptions) as a WorkCalendar. Pure, so client code
 * can use it too.
 */
export function toWorkCalendar(row: {
  weekdays: { day: number; working: boolean }[];
  exceptions: { date: string; working: boolean }[];
}): WorkCalendar {
  const weekdays = [false, false, false, false, false, false, false];
  for (const d of row.weekdays) {
    if (d.day >= 0 && d.day <= 6) weekdays[d.day] = d.working;
  }
  return {
    weekdays,
    exceptions: row.exceptions.map((e) => ({
      date: e.date,
      working: e.working,
    })),
  };
}

function ymd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function md(d: Date): string {
  return ymd(d).slice(5);
}

export function isWorkingDay(
  date: Date | string,
  calendar?: WorkCalendar | null
): boolean {
  const iso = typeof date === "string" ? date.slice(0, 10) : ymd(date);
  if (calendar && calendar.weekdays.length === 7) {
    const ex = calendar.exceptions.find((e) => e.date === iso);
    if (ex) return ex.working;
    const day = new Date(`${iso}T12:00:00Z`).getUTCDay();
    return Boolean(calendar.weekdays[day]);
  }
  const d = typeof date === "string" ? new Date(`${iso}T12:00:00Z`) : date;
  const day = d.getUTCDay();
  if (day === 0 || day === 6) return false;
  if (FIXED_HOLIDAYS.has(md(d))) return false;
  return true;
}

const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

/**
 * Why a day is not worked, in a few words: the holiday's name (a calendar
 * exception's name, or the built-in T&T holiday), else "weekend" (or the
 * weekday's name when the calendar rests on a weekday). Null on a working
 * day. Explains recurring-task moves ("Moved to Fri: Corpus Christi").
 */
export function nonWorkingReason(
  date: string,
  calendar?: {
    weekdays: boolean[];
    exceptions: { date: string; working: boolean; name?: string | null }[];
  } | null
): string | null {
  const iso = date.slice(0, 10);
  if (isWorkingDay(iso, calendar)) return null;
  const day = new Date(`${iso}T12:00:00Z`).getUTCDay();
  const weekendName = day === 0 || day === 6 ? "weekend" : `${WEEKDAY_NAMES[day]} (not a working day)`;
  if (calendar && calendar.weekdays.length === 7) {
    const ex = calendar.exceptions.find((e) => e.date === iso);
    if (ex && !ex.working) {
      const name = (ex.name ?? "").trim();
      return name && name.toLowerCase() !== "exception" ? name : "Holiday";
    }
    return weekendName;
  }
  return FIXED_HOLIDAY_NAMES.get(iso.slice(5)) ?? weekendName;
}

/** Add N working days (Mon–Fri, skipping TT fixed holidays). N=0 returns start. */
export function addWorkingDays(start: Date | string, workingDays: number): string {
  const d =
    typeof start === "string"
      ? new Date(`${start}T12:00:00Z`)
      : new Date(start.getTime());
  if (workingDays <= 0) {
    while (!isWorkingDay(d)) d.setUTCDate(d.getUTCDate() + 1);
    return ymd(d);
  }
  let left = workingDays;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (isWorkingDay(d)) left -= 1;
  }
  return ymd(d);
}

export function countWorkingDays(
  from: string,
  to: string,
  calendar?: WorkCalendar | null
): number {
  if (to < from) return 0;
  let n = 0;
  const d = new Date(`${from}T12:00:00Z`);
  const end = new Date(`${to}T12:00:00Z`);
  while (d <= end) {
    if (isWorkingDay(d, calendar)) n += 1;
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return n;
}

function nextIso(iso: string, step: 1 | -1): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + step);
  return ymd(d);
}

/**
 * Working days in [from, to), negative when `to` is before `from`. This is
 * the day offset CPM uses once durations are counted in working days.
 */
export function workingDaysBetween(
  from: string,
  to: string,
  calendar?: WorkCalendar | null
): number {
  if (to === from) return 0;
  if (to > from) return countWorkingDays(from, nextIso(to, -1), calendar);
  return -countWorkingDays(to, nextIso(from, -1), calendar);
}

/** Longest walk an axis makes (about 55 years of days), so bad dates stay cheap. */
const AXIS_MAX_STEPS = 20_000;

export type WorkingDayAxis = {
  /** Working days in [origin, date); negative before origin. */
  index(date: string): number;
  /** The working day at `index` (0 = first working day on or after origin). */
  at(index: number): string;
};

/**
 * Maps dates to working-day offsets from `origin` and back, for turning CPM
 * day offsets into calendar dates. Walks each day once and caches, so a
 * whole schedule costs one pass over its date range.
 */
export function workingDayAxis(
  origin: string,
  calendar?: WorkCalendar | null
): WorkingDayAxis {
  const valid = Boolean(calendar && calendar.weekdays.length === 7);
  const exceptions = new Map(
    valid ? calendar!.exceptions.map((e) => [e.date, e.working] as const) : []
  );
  const working = (iso: string): boolean => {
    if (!valid) return isWorkingDay(iso, null);
    const ex = exceptions.get(iso);
    if (ex != null) return ex;
    return Boolean(calendar!.weekdays[new Date(`${iso}T12:00:00Z`).getUTCDay()]);
  };

  // forward[k] = k-th working day on/after origin; back[k] = (k+1)-th before it.
  const forward: string[] = [];
  const back: string[] = [];
  let fCursor = origin;
  let bCursor = origin;
  let steps = 0;

  const growForward = () => {
    while (steps++ < AXIS_MAX_STEPS) {
      const day = fCursor;
      fCursor = nextIso(fCursor, 1);
      if (working(day)) {
        forward.push(day);
        return true;
      }
    }
    return false;
  };
  const growBack = () => {
    while (steps++ < AXIS_MAX_STEPS) {
      bCursor = nextIso(bCursor, -1);
      if (working(bCursor)) {
        back.push(bCursor);
        return true;
      }
    }
    return false;
  };

  return {
    index(date) {
      if (date >= origin) {
        while (fCursor <= date && growForward());
        // Working days strictly before `date`.
        let lo = 0;
        let hi = forward.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if ((forward[mid] ?? "") < date) lo = mid + 1;
          else hi = mid;
        }
        return lo;
      }
      while (bCursor > date && growBack());
      // Working days in [date, origin).
      let n = 0;
      while (n < back.length && (back[n] ?? "") >= date) n += 1;
      return -n;
    },
    at(index) {
      if (index >= 0) {
        while (forward.length <= index && growForward());
        return forward[Math.min(index, forward.length - 1)] ?? origin;
      }
      const k = -index - 1;
      while (back.length <= k && growBack());
      return back[Math.min(k, back.length - 1)] ?? origin;
    },
  };
}
