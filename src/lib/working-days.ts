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
 * The built-in calendar as a value, for code that reads a missing calendar as
 * "count every day" (cpm.ts). Without seven weekdays, every function here
 * uses the built-in Monday to Friday less the fixed holidays.
 */
export const BUILT_IN_CALENDAR: WorkCalendar = { weekdays: [], exceptions: [] };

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

// ------------------------------------------------------------------ index
//
// Each calendar gets an index the first time it is used: its exceptions by
// day number and, on demand, a running count of working days. Answers are
// exactly the rule above (first matching exception wins, else the weekday;
// the built-in week less fixed holidays without a calendar); only the cost
// changes, from a scan of every exception per day to a lookup, and from a
// walk over every day to a subtraction. Anything that is not a real
// YYYY-MM-DD date takes the original path, so odd input behaves as before.

type CalendarIndex = {
  /** Null = the built-in Monday–Friday less fixed holidays. */
  weekdays: boolean[] | null;
  weekdayKey: string;
  exceptionsRef: readonly unknown[] | null;
  exceptionsLength: number;
  /** Day number → `working` of the first exception on that date. */
  exceptions: Map<number, unknown>;
  /** prefix[i] = working days in [base, base + i). */
  base: number;
  prefix: Int32Array | null;
};

const BUILTIN_INDEX: CalendarIndex = {
  weekdays: null,
  weekdayKey: "builtin",
  exceptionsRef: null,
  exceptionsLength: 0,
  exceptions: new Map(),
  base: 0,
  prefix: null,
};
const calendarIndexes = new WeakMap<object, CalendarIndex>();
/** Longest stretch one running count covers (about 160 years). */
const PREFIX_MAX_DAYS = 60_000;
const PREFIX_SLACK_DAYS = 366;

/** Days since 1970-01-01 for a real YYYY-MM-DD date; null otherwise (Feb 30, 2027-1-5, …). */
function epochDay(iso: string): number | null {
  if (iso.length !== 10 || iso.charCodeAt(4) !== 45 || iso.charCodeAt(7) !== 45) return null;
  let y = 0;
  for (let i = 0; i < 4; i++) {
    const c = iso.charCodeAt(i) - 48;
    if (c < 0 || c > 9) return null;
    y = y * 10 + c;
  }
  const m0 = iso.charCodeAt(5) - 48;
  const m1 = iso.charCodeAt(6) - 48;
  const d0 = iso.charCodeAt(8) - 48;
  const d1 = iso.charCodeAt(9) - 48;
  if (m0 < 0 || m0 > 9 || m1 < 0 || m1 > 9 || d0 < 0 || d0 > 9 || d1 < 0 || d1 > 9) return null;
  const m = m0 * 10 + m1;
  const d = d0 * 10 + d1;
  if (m < 1 || m > 12 || d < 1) return null;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const dim = m === 2 ? (leap ? 29 : 28) : m === 4 || m === 6 || m === 9 || m === 11 ? 30 : 31;
  if (d > dim) return null;
  // Days from civil (proleptic Gregorian), exact for every year 0000–9999.
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146_097 + doe - 719_468;
}

/** Sunday = 0 for a day number (1970-01-01 was a Thursday). */
function weekdayOf(k: number): number {
  return (((k + 4) % 7) + 7) % 7;
}

/**
 * The calendar's index, rebuilt when its weekdays or its exceptions list
 * (a new array or a different length) change. Calendars are built whole
 * and not edited in place, so that is enough to keep it current.
 */
function indexOf(calendar: WorkCalendar | null | undefined): CalendarIndex {
  if (!calendar || calendar.weekdays.length !== 7) return BUILTIN_INDEX;
  const ex = calendar.exceptions;
  const hit = calendarIndexes.get(calendar);
  if (hit && hit.exceptionsRef === ex && hit.exceptionsLength === ex.length && sameWeek(hit.weekdays!, calendar.weekdays)) {
    return hit;
  }
  const weekdayKey = calendar.weekdays.map((w) => (w ? "1" : "0")).join("");
  const exceptions = new Map<number, unknown>();
  for (const e of ex) {
    // Only an exact YYYY-MM-DD can equal a date the rule looks up.
    const k = typeof e.date === "string" ? epochDay(e.date) : null;
    if (k != null && !exceptions.has(k)) exceptions.set(k, e.working);
  }
  const index: CalendarIndex = {
    weekdays: calendar.weekdays.map(Boolean),
    weekdayKey,
    exceptionsRef: ex,
    exceptionsLength: ex.length,
    exceptions,
    base: 0,
    prefix: null,
  };
  calendarIndexes.set(calendar, index);
  return index;
}

function sameWeek(a: readonly boolean[], b: readonly boolean[]): boolean {
  for (let i = 0; i < 7; i++) if (a[i] !== Boolean(b[i])) return false;
  return true;
}

function dayWorks(index: CalendarIndex, k: number, iso: string): boolean {
  if (index.weekdays) {
    if (index.exceptions.has(k)) return index.exceptions.get(k) as boolean;
    return index.weekdays[weekdayOf(k)]!;
  }
  const day = weekdayOf(k);
  if (day === 0 || day === 6) return false;
  return !FIXED_HOLIDAYS.has(iso.slice(5));
}

/** First and last day numbers `civilIso` formats (0000-01-01, 9999-12-31). */
const CIVIL_MIN = -719_528;
const CIVIL_MAX = 2_932_896;

/**
 * YYYY-MM-DD for a day number without a Date (1.48.0): the same string as
 * `toISOString().slice(0, 10)` for every day of years 0000–9999 (checked
 * day by day), several times faster in loops over every calendar day.
 */
function civilIso(k: number): string {
  const z = k + 719_468;
  const era = Math.floor(z / 146_097);
  const doe = z - era * 146_097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36_524) - Math.floor(doe / 146_096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  const y = yoe + era * 400 + (m <= 2 ? 1 : 0);
  const yy = y < 10 ? `000${y}` : y < 100 ? `00${y}` : y < 1000 ? `0${y}` : `${y}`;
  return `${yy}-${m < 10 ? "0" : ""}${m}-${d < 10 ? "0" : ""}${d}`;
}

function isoOfEpochDay(k: number): string {
  if (k >= CIVIL_MIN && k <= CIVIL_MAX) return civilIso(k);
  return new Date(k * 86_400_000).toISOString().slice(0, 10);
}

/** Working days in [a, b] (day numbers, a ≤ b); null when too wide to index. */
function countIndexed(index: CalendarIndex, a: number, b: number): number | null {
  const covered = index.prefix && a >= index.base && b + 1 <= index.base + index.prefix.length - 1;
  if (!covered) {
    const lo = Math.min(a, index.prefix ? index.base : a) - PREFIX_SLACK_DAYS;
    const hi = Math.max(b, index.prefix ? index.base + index.prefix.length - 2 : b) + PREFIX_SLACK_DAYS;
    if (hi - lo + 1 > PREFIX_MAX_DAYS) {
      // Bad or far-flung dates: count the span on its own (exact, no cache).
      if (b - a + 1 > PREFIX_MAX_DAYS) return null;
      let n = 0;
      for (let k = a; k <= b; k++) if (workingOn(index, k)) n += 1;
      return n;
    }
    const prefix = new Int32Array(hi - lo + 2);
    for (let k = lo; k <= hi; k++) prefix[k - lo + 1] = prefix[k - lo]! + (workingOn(index, k) ? 1 : 0);
    index.base = lo;
    index.prefix = prefix;
  }
  const p = index.prefix!;
  return p[b + 1 - index.base]! - p[a - index.base]!;
}

function workingOn(index: CalendarIndex, k: number): boolean {
  if (index.weekdays) {
    if (index.exceptions.has(k)) return Boolean(index.exceptions.get(k));
    return index.weekdays[weekdayOf(k)]!;
  }
  const day = weekdayOf(k);
  if (day === 0 || day === 6) return false;
  return !FIXED_HOLIDAYS.has(isoOfEpochDay(k).slice(5));
}

/** Days since 1970-01-01 for a real YYYY-MM-DD date, else null (for interval maths). */
export function isoDayNumber(iso: string): number | null {
  return epochDay(iso);
}

/**
 * `iso`'s first ten characters moved by `days`, exactly as
 * `new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)`
 * answers (throwing as it does for a date Date cannot read), without a Date
 * for real days in years 0000–9999 (1.48.0).
 */
export function shiftIsoDay(iso: string, days: number): string {
  const day = iso.slice(0, 10);
  const k = epochDay(day);
  if (k != null && Number.isInteger(days)) {
    const t = k + days;
    if (t >= CIVIL_MIN && t <= CIVIL_MAX) return civilIso(t);
  }
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** A real YYYY-MM-DD day starts `v` (no Date needed to say so). */
export function startsWithRealDay(v: string): boolean {
  return epochDay(v.slice(0, 10)) != null;
}

/** YYYY-MM-DD for a day number from `isoDayNumber`. */
export function dayNumberIso(k: number): string {
  return isoOfEpochDay(k);
}

/**
 * `isWorkingDay` by day number, for loops over many days: answers from the
 * calendar's running count, so each day costs a subtraction.
 */
export function workingDayNumberTest(calendar?: WorkCalendar | null): (k: number) => boolean {
  const index = indexOf(calendar);
  return (k) => {
    const n = countIndexed(index, k, k);
    return n == null ? workingOn(index, k) : n === 1;
  };
}

/** Working days in [a, b] by day number (0 when b < a); same answer as `countWorkingDays`. */
export function countWorkingDayNumbers(a: number, b: number, calendar?: WorkCalendar | null): number {
  if (b < a) return 0;
  const index = indexOf(calendar);
  const n = countIndexed(index, a, b);
  if (n != null) return n;
  let c = 0;
  for (let k = a; k <= b; k++) if (workingOn(index, k)) c += 1;
  return c;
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
  const k = epochDay(iso);
  if (k != null) return dayWorks(indexOf(calendar), k, iso);
  return isWorkingDaySlow(date, iso, calendar);
}

/** The original rule, for dates the index does not cover (not a real YYYY-MM-DD). */
function isWorkingDaySlow(
  date: Date | string,
  iso: string,
  calendar?: WorkCalendar | null
): boolean {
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
  const a = from.length === 10 ? epochDay(from) : null;
  const b = a != null && to.length === 10 ? epochDay(to) : null;
  if (a != null && b != null) {
    const fast = countIndexed(indexOf(calendar), a, b);
    if (fast != null) return fast;
  }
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
  // `working` for `iso` = day number `k` (1.48.0): the same answer without
  // making a Date per day (the walk was most of a link-warning pass).
  const workingK = (k: number, iso: string): boolean => {
    if (!valid) return dayWorks(BUILTIN_INDEX, k, iso);
    const ex = exceptions.get(iso);
    if (ex != null) return ex;
    return Boolean(calendar!.weekdays[weekdayOf(k)]);
  };

  // forward[k] = k-th working day on/after origin; back[k] = (k+1)-th before it.
  const forward: string[] = [];
  const back: string[] = [];
  let fCursor = origin;
  let bCursor = origin;
  // The cursors' day numbers while they are real days in years 0000–9999;
  // null from there on (an odd origin, or the walk left that range), when
  // the steps go through Date as before.
  let fK = epochDay(origin);
  let bK = fK;
  let steps = 0;

  const growForward = () => {
    while (steps++ < AXIS_MAX_STEPS) {
      const day = fCursor;
      const works = fK != null ? workingK(fK, day) : working(day);
      if (fK != null && fK < CIVIL_MAX) {
        fK += 1;
        fCursor = civilIso(fK);
      } else {
        fK = null;
        fCursor = nextIso(fCursor, 1);
      }
      if (works) {
        forward.push(day);
        return true;
      }
    }
    return false;
  };
  const growBack = () => {
    while (steps++ < AXIS_MAX_STEPS) {
      if (bK != null && bK > CIVIL_MIN) {
        bK -= 1;
        bCursor = civilIso(bK);
      } else {
        bK = null;
        bCursor = nextIso(bCursor, -1);
      }
      if (bK != null ? workingK(bK, bCursor) : working(bCursor)) {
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
