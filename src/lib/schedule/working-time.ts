/**
 * Calendar working times (release H): the hours worked on each day.
 *
 * Pure (no I/O, no stores), so the server, the calendar editor and the
 * Gantt run the same code.
 *
 * ## The model
 *
 * A calendar may hold shift hours for each weekday (`working_times` on
 * `schedule_calendars`): seven lists, 0 = Sunday … 6 = Saturday, each a list
 * of `{ from: "07:00", to: "12:00" }` pieces. An empty list is a day off.
 * A dated exception may carry its own pieces (a half day before a holiday);
 * a working exception without pieces works the weekday's normal hours.
 *
 * - **A night shift** is stored as two pieces either side of midnight: a
 *   Monday 22:00–06:00 shift is Monday 22:00–24:00 plus Tuesday 00:00–06:00.
 *   `24:00` is allowed as an end and means midnight at the end of the day.
 * - **Hours per day** (`hours_per_day`) is kept in sync: the most common
 *   length of a working weekday (`hoursPerDayFromTimes`). A shorter day
 *   (a half-day Friday) counts its own hours in effort and timephased work.
 * - **A calendar without working times** behaves exactly as before: each
 *   working day has `hours_per_day` hours. Where a clock time is needed
 *   (`workMinutesBetween`, `addWorkMinutes`) it is read as Project's
 *   standard day, 08:00–12:00 and 13:00–17:00 for 8 hours.
 *
 * The day-based helpers in `lib/working-days.ts` are unchanged: whether a
 * day is worked still comes from the weekday flags and exceptions, which
 * the editor keeps in sync with the pieces.
 */
import { isWorkingDay, toWorkCalendar, type WorkCalendar } from "@/lib/working-days";

export type TimeRange = { from: string; to: string };

/** Seven lists of pieces, 0 = Sunday … 6 = Saturday. An empty list is a day off. */
export type WeekTimes = TimeRange[][];

export type TimedException = {
  date: string;
  working: boolean;
  name?: string | null;
  /** Working hours on this date. Absent or empty = the weekday's normal hours. */
  times?: TimeRange[] | null;
};

/**
 * A WorkCalendar that may know its shift hours. Every day-based helper takes
 * it as a WorkCalendar; only code that asks for hours reads `times`.
 */
export type TimedWorkCalendar = {
  weekdays: boolean[];
  exceptions: TimedException[];
  /** Shift hours per weekday. Absent = a day-based calendar. */
  times?: WeekTimes | null;
  /** The calendar's hours per day: a standard day, and the unit of load. */
  hoursPerDay?: number | null;
};

/** A stored calendar row (`schedule_calendars`), as far as hours go. */
export type CalendarRowWithTimes = {
  weekdays: { day: number; working: boolean }[];
  exceptions: { date: string; working: boolean; name?: string | null; times?: TimeRange[] | null }[];
  hours_per_day?: number | null;
  working_times?: unknown;
};

const DAY_MINUTES = 24 * 60;
const DEFAULT_HPD = 8;
/** Longest walk the clock makes (about 55 years of days), so bad input stays cheap. */
const MAX_DAYS = 20_000;

export const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

// ------------------------------------------------------------------ times

/** "07:30" → 450. "24:00" is allowed (end of day). Null when not a time. */
export function parseHm(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(raw.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (min > 59 || h > 24 || (h === 24 && min !== 0)) return null;
  return h * 60 + min;
}

/** 450 → "07:30"; 1440 → "24:00". */
export function formatHm(minutes: number): string {
  const m = Math.max(0, Math.min(DAY_MINUTES, Math.round(minutes)));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

type Piece = { from: number; to: number };

function piecesOf(ranges: readonly TimeRange[] | null | undefined): Piece[] {
  const out: Piece[] = [];
  for (const r of ranges ?? []) {
    const from = parseHm(r?.from);
    const to = parseHm(r?.to);
    if (from == null || to == null || to <= from) continue;
    out.push({ from, to });
  }
  out.sort((a, b) => a.from - b.from || a.to - b.to);
  // Overlaps count once; pieces that only touch stay apart (two shifts).
  const merged: Piece[] = [];
  for (const p of out) {
    const last = merged[merged.length - 1];
    if (last && p.from < last.to) last.to = Math.max(last.to, p.to);
    else merged.push({ ...p });
  }
  return merged;
}

/**
 * Valid pieces only, in order, overlaps joined. A piece must end after it
 * starts; an overnight shift has to be split first (`splitOvernight`).
 */
export function normalizeRanges(ranges: readonly TimeRange[] | null | undefined): TimeRange[] {
  return piecesOf(ranges).map((p) => ({ from: formatHm(p.from), to: formatHm(p.to) }));
}

/** Minutes worked in these pieces. */
export function rangesMinutes(ranges: readonly TimeRange[] | null | undefined): number {
  return piecesOf(ranges).reduce((n, p) => n + p.to - p.from, 0);
}

/**
 * Stored working times as seven lists, or null when there are none (a
 * day-based calendar). Takes the stored JSON: an array of seven lists, or
 * an object keyed 0–6. A week with no piece at all is read as none.
 */
export function normalizeWeekTimes(raw: unknown): WeekTimes | null {
  if (raw == null) return null;
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  const lists: unknown[] = [];
  if (Array.isArray(value)) {
    if (value.length !== 7) return null;
    lists.push(...value);
  } else if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    for (let d = 0; d < 7; d++) lists.push(obj[String(d)] ?? []);
  } else {
    return null;
  }
  const week = lists.map((l) => (Array.isArray(l) ? normalizeRanges(l as TimeRange[]) : []));
  return week.some((d) => d.length) ? week : null;
}

/** Why these pieces can't be saved, in plain words; null when they can. */
export function rangesError(ranges: readonly TimeRange[]): string | null {
  const parsed: Piece[] = [];
  for (const r of ranges) {
    const from = parseHm(r.from);
    const to = parseHm(r.to);
    if (from == null || to == null) return "Times are written as HH:MM, for example 07:30.";
    if (from === DAY_MINUTES) return "A shift can't start at 24:00. Start it at 00:00 the next day.";
    if (to === from) return `${r.from}–${r.to} is no time at all.`;
    if (to < from) return `${r.from}–${r.to} runs past midnight: split it at 24:00.`;
    parsed.push({ from, to });
  }
  parsed.sort((a, b) => a.from - b.from);
  for (let i = 1; i < parsed.length; i++) {
    if (parsed[i]!.from < parsed[i - 1]!.to) {
      return `${formatHm(parsed[i - 1]!.from)}–${formatHm(parsed[i - 1]!.to)} and ${formatHm(parsed[i]!.from)}–${formatHm(parsed[i]!.to)} overlap.`;
    }
  }
  return null;
}

/**
 * A shift typed as "22:00 to 06:00" on `day` (0 = Sunday): the piece up to
 * midnight on that day and the rest on the next. A shift that ends after it
 * starts is one piece.
 */
export function splitOvernight(
  day: number,
  from: string,
  to: string
): { day: number; range: TimeRange }[] {
  const f = parseHm(from);
  const t = parseHm(to);
  if (f == null || t == null) return [];
  if (t > f) return [{ day, range: { from: formatHm(f), to: formatHm(t) } }];
  const out = [{ day, range: { from: formatHm(f), to: "24:00" } }];
  if (t > 0) out.push({ day: (day + 1) % 7, range: { from: "00:00", to: formatHm(t) } });
  return out;
}

/** "08:00–12:00, 13:00–17:00"; "Day off" when empty. */
export function describeRanges(ranges: readonly TimeRange[] | null | undefined): string {
  const list = normalizeRanges(ranges);
  return list.length ? list.map((r) => `${r.from}–${r.to}`).join(", ") : "Day off";
}

/** "8 h", "7.5 h", "4 h 15 min" → hours as people read them. */
export function formatHours(hours: number): string {
  const h = Math.round(hours * 100) / 100;
  return `${h} h`;
}

// --------------------------------------------------------- hours per day

/**
 * The calendar's hours per day: the most common length of a working weekday
 * (a longer one wins a tie), so a half-day Friday does not lower it. Null
 * when no weekday is worked.
 */
export function hoursPerDayFromTimes(times: WeekTimes | null | undefined): number | null {
  if (!times) return null;
  const count = new Map<number, number>();
  for (const day of times) {
    const minutes = rangesMinutes(day);
    if (minutes > 0) count.set(minutes, (count.get(minutes) ?? 0) + 1);
  }
  let best: number | null = null;
  let bestCount = 0;
  for (const [minutes, n] of count) {
    if (n > bestCount || (n === bestCount && best != null && minutes > best)) {
      best = minutes;
      bestCount = n;
    }
  }
  return best == null ? null : Math.round((best / 60) * 100) / 100;
}

/** Weekday rows (0 = Sunday) that match the pieces: worked when a day has any. */
export function weekdaysFromTimes(times: WeekTimes): { day: number; working: boolean }[] {
  return times.map((list, day) => ({ day, working: rangesMinutes(list) > 0 }));
}

/**
 * A standard day of `hoursPerDay` hours as clock times, for calendars that
 * have no working times: 08:00–12:00 and 13:00 onwards (Project's
 * Standard), or from midnight when that would run past 24:00.
 */
export function standardDayRanges(hoursPerDay: number | null | undefined): TimeRange[] {
  const hpd = typeof hoursPerDay === "number" && hoursPerDay > 0 ? Math.min(24, hoursPerDay) : DEFAULT_HPD;
  const minutes = Math.round(hpd * 60);
  if (minutes <= 240) return [{ from: "08:00", to: formatHm(480 + minutes) }];
  if (13 * 60 + minutes - 240 <= DAY_MINUTES) {
    return [
      { from: "08:00", to: "12:00" },
      { from: "13:00", to: formatHm(13 * 60 + minutes - 240) },
    ];
  }
  return [{ from: "00:00", to: formatHm(minutes) }];
}

// ------------------------------------------------------------- calendars

/**
 * A stored calendar row as a WorkCalendar that knows its hours. A row with
 * no working times gives exactly `toWorkCalendar(row)` (no extra fields),
 * so everything day-based is unchanged. With working times, the weekday
 * flags follow the pieces.
 */
export function toTimedWorkCalendar(row: CalendarRowWithTimes): TimedWorkCalendar {
  const times = normalizeWeekTimes(row.working_times);
  if (!times) return toWorkCalendar(row);
  const hpd =
    typeof row.hours_per_day === "number" && row.hours_per_day > 0
      ? row.hours_per_day
      : (hoursPerDayFromTimes(times) ?? DEFAULT_HPD);
  return {
    weekdays: times.map((list) => list.length > 0),
    exceptions: row.exceptions.map((e) => {
      const own = e.working ? normalizeRanges(e.times) : [];
      return own.length ? { date: e.date, working: e.working, times: own } : { date: e.date, working: e.working };
    }),
    times,
    hoursPerDay: hpd,
  };
}

/** True when the calendar holds shift hours. */
export function hasWorkingTimes(
  cal: WorkCalendar | TimedWorkCalendar | null | undefined
): cal is TimedWorkCalendar & { times: WeekTimes } {
  return Boolean(cal && (cal as TimedWorkCalendar).times && (cal as TimedWorkCalendar).times!.length === 7);
}

function dowOf(iso: string): number {
  return new Date(`${iso.slice(0, 10)}T12:00:00Z`).getUTCDay();
}

/**
 * The pieces worked on `date`. A calendar without working times gives its
 * standard day on working days (`standardDayRanges`). No calendar = Monday
 * to Friday less T&T fixed holidays, 8 hours.
 */
export function dayRanges(
  cal: WorkCalendar | TimedWorkCalendar | null | undefined,
  date: string,
  hoursPerDay?: number | null
): TimeRange[] {
  const iso = date.slice(0, 10);
  const hpd = hoursPerDay ?? (cal as TimedWorkCalendar | null | undefined)?.hoursPerDay ?? null;
  if (!hasWorkingTimes(cal)) {
    return isWorkingDay(iso, cal ?? null) ? standardDayRanges(hpd) : [];
  }
  const ex = (cal.exceptions as TimedException[]).find((e) => e.date === iso);
  const weekday = cal.times[dowOf(iso)] ?? [];
  if (ex) {
    if (!ex.working) return [];
    const own = normalizeRanges(ex.times);
    if (own.length) return own;
    return weekday.length ? weekday : standardDayRanges(hpd);
  }
  return weekday;
}

/** Minutes worked on `date` (see `dayRanges`). */
export function workMinutesOnDay(
  cal: WorkCalendar | TimedWorkCalendar | null | undefined,
  date: string,
  hoursPerDay?: number | null
): number {
  return rangesMinutes(dayRanges(cal, date, hoursPerDay));
}

/**
 * Hours worked on each date, or null for a calendar without working times
 * (every working day is then a standard day). Engines use null to keep
 * their day-based maths exactly as it was.
 */
export function calendarHoursOn(
  cal: WorkCalendar | TimedWorkCalendar | null | undefined
): ((date: string) => number) | null {
  if (!hasWorkingTimes(cal)) return null;
  const cache = new Map<string, number>();
  return (date) => {
    const iso = date.slice(0, 10);
    let h = cache.get(iso);
    if (h == null) {
      h = workMinutesOnDay(cal, iso) / 60;
      cache.set(iso, h);
    }
    return h;
  };
}

/**
 * Hours on each date when the hours come from two calendars (a resource's
 * and a task's own, which both have to be worked): the shorter of the two.
 * A calendar without working times gives `hoursPerDay` on its working
 * days. Null when neither has working times.
 */
export function bothCalendarsHoursOn(
  a: WorkCalendar | TimedWorkCalendar | null | undefined,
  b: WorkCalendar | TimedWorkCalendar | null | undefined,
  hoursPerDay: number
): ((date: string) => number) | null {
  const ha = calendarHoursOn(a);
  const hb = calendarHoursOn(b);
  if (!ha && !hb) return null;
  const of = (h: ((d: string) => number) | null, cal: WorkCalendar | null | undefined) =>
    h ?? ((d: string) => (isWorkingDay(d, cal ?? null) ? hoursPerDay : 0));
  const fa = of(ha, a);
  const fb = of(hb, b);
  return (d) => Math.min(fa(d), fb(d));
}

/**
 * Days whose hours are shorter than the calendar's hours per day (a half-day
 * Friday, the first and last nights of a night shift), each with its hours.
 * Empty for a calendar without working times.
 */
export function shortDays(
  cal: WorkCalendar | TimedWorkCalendar | null | undefined,
  dates: readonly string[]
): Map<string, number> {
  const out = new Map<string, number>();
  const hoursOn = calendarHoursOn(cal);
  if (!hoursOn) return out;
  const hpd = (cal as TimedWorkCalendar).hoursPerDay ?? DEFAULT_HPD;
  for (const d of dates) {
    const h = hoursOn(d);
    if (h > 0 && h < hpd - 1e-9) out.set(d, h);
  }
  return out;
}

// ------------------------------------------------------------------ clock

type Moment = { date: string; minute: number };

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** "2027-03-01" (= 00:00) or "2027-03-01T07:30" → a date and minute of the day. */
function parseMoment(raw: string): Moment | null {
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{1,2}:\d{2})(?::\d{2}(?:\.\d+)?)?)?/.exec(raw.trim());
  if (!m) return null;
  const minute = m[2] ? parseHm(m[2]) : 0;
  if (minute == null) return null;
  if (minute === DAY_MINUTES) return { date: addDays(m[1]!, 1), minute: 0 };
  return { date: m[1]!, minute };
}

/** A moment as "YYYY-MM-DDTHH:MM"; midnight at the end of a day is the next day's 00:00. */
function formatMoment(date: string, minute: number): string {
  if (minute >= DAY_MINUTES) return `${addDays(date, 1)}T00:00`;
  return `${date}T${formatHm(minute)}`;
}

function piecesOn(cal: WorkCalendar | TimedWorkCalendar | null | undefined, date: string, hpd?: number | null): Piece[] {
  return piecesOf(dayRanges(cal, date, hpd));
}

/**
 * Working minutes from `from` up to `to` (moments: "YYYY-MM-DD" for
 * midnight, or "YYYY-MM-DDTHH:MM"). Negative when `to` is earlier.
 */
export function workMinutesBetween(
  cal: WorkCalendar | TimedWorkCalendar | null | undefined,
  from: string,
  to: string,
  hoursPerDay?: number | null
): number {
  const a = parseMoment(from);
  const b = parseMoment(to);
  if (!a || !b) return 0;
  const before = (x: Moment, y: Moment) => x.date < y.date || (x.date === y.date && x.minute < y.minute);
  if (before(b, a)) return -workMinutesBetween(cal, to, from, hoursPerDay);
  let total = 0;
  let date = a.date;
  for (let guard = 0; date <= b.date && guard < MAX_DAYS; guard++, date = addDays(date, 1)) {
    const lo = date === a.date ? a.minute : 0;
    const hi = date === b.date ? b.minute : DAY_MINUTES;
    if (hi <= lo) continue;
    for (const p of piecesOn(cal, date, hoursPerDay)) {
      total += Math.max(0, Math.min(p.to, hi) - Math.max(p.from, lo));
    }
  }
  return total;
}

/**
 * The moment `minutes` working minutes after `from` (before it when
 * negative), as "YYYY-MM-DDTHH:MM". Going forward it is when the last
 * minute is done, so a day's work from 08:00 ends at 17:00, not 13:00 the
 * next working moment. 0 gives `from` unchanged. Null when the calendar
 * never works.
 */
export function addWorkMinutes(
  cal: WorkCalendar | TimedWorkCalendar | null | undefined,
  from: string,
  minutes: number,
  hoursPerDay?: number | null
): string | null {
  const start = parseMoment(from);
  if (!start || !Number.isFinite(minutes)) return null;
  if (minutes === 0) return formatMoment(start.date, start.minute);
  let left = Math.abs(minutes);
  if (minutes > 0) {
    let date = start.date;
    let cursor = start.minute;
    for (let guard = 0; guard < MAX_DAYS; guard++) {
      for (const p of piecesOn(cal, date, hoursPerDay)) {
        if (p.to <= cursor) continue;
        const begin = Math.max(p.from, cursor);
        const room = p.to - begin;
        if (left <= room) return formatMoment(date, begin + left);
        left -= room;
      }
      date = addDays(date, 1);
      cursor = 0;
    }
    return null;
  }
  let date = start.date;
  let cursor = start.minute === 0 ? DAY_MINUTES : start.minute;
  if (start.minute === 0) date = addDays(date, -1);
  for (let guard = 0; guard < MAX_DAYS; guard++) {
    const pieces = piecesOn(cal, date, hoursPerDay);
    for (let i = pieces.length - 1; i >= 0; i--) {
      const p = pieces[i]!;
      if (p.from >= cursor) continue;
      const end = Math.min(p.to, cursor);
      const room = end - p.from;
      if (left <= room) return formatMoment(date, end - left);
      left -= room;
    }
    date = addDays(date, -1);
    cursor = DAY_MINUTES;
  }
  return null;
}

// ---------------------------------------------------------------- presets

export type WorkingTimesPreset = {
  key: "office" | "site" | "two_shifts" | "24_hours";
  label: string;
  /** One line for the editor. */
  hint: string;
  times: WeekTimes;
};

const week = (days: readonly number[], ranges: TimeRange[]): WeekTimes =>
  [0, 1, 2, 3, 4, 5, 6].map((d) => (days.includes(d) ? ranges.map((r) => ({ ...r })) : []));

const MON_FRI = [1, 2, 3, 4, 5];

export const WORKING_TIMES_PRESETS: readonly WorkingTimesPreset[] = [
  {
    key: "office",
    label: "Office 8–5 with lunch",
    hint: "Mon–Fri 08:00–12:00 and 13:00–17:00 (8 h)",
    times: week(MON_FRI, [
      { from: "08:00", to: "12:00" },
      { from: "13:00", to: "17:00" },
    ]),
  },
  {
    key: "site",
    label: "Site 7–4",
    hint: "Mon–Fri 07:00–12:00 and 13:00–16:00 (8 h)",
    times: week(MON_FRI, [
      { from: "07:00", to: "12:00" },
      { from: "13:00", to: "16:00" },
    ]),
  },
  {
    key: "two_shifts",
    label: "Two shifts",
    hint: "Mon–Fri 06:00–14:00 and 14:00–22:00 (16 h)",
    times: week(MON_FRI, [
      { from: "06:00", to: "14:00" },
      { from: "14:00", to: "22:00" },
    ]),
  },
  {
    key: "24_hours",
    label: "24 hours",
    hint: "Every day, round the clock (24 h)",
    times: week([0, 1, 2, 3, 4, 5, 6], [{ from: "00:00", to: "24:00" }]),
  },
];

/** The working times to start the editor from: the calendar's, else Office for its working weekdays. */
export function startingTimes(row: CalendarRowWithTimes): WeekTimes {
  const own = normalizeWeekTimes(row.working_times);
  if (own) return own;
  const working = new Set(row.weekdays.filter((d) => d.working).map((d) => d.day));
  const std = standardDayRanges(row.hours_per_day);
  return [0, 1, 2, 3, 4, 5, 6].map((d) => (working.has(d) ? std.map((r) => ({ ...r })) : []));
}
