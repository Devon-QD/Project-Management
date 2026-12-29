/**
 * Part-day dates (release I, 1.25): tasks that start and finish at a time of
 * day, durations in hours, and lags in hours.
 *
 * Pure (no I/O, no stores), so the server, the task panel and the Gantt run
 * the same code.
 *
 * ## The model
 *
 * - A task stores dates as before (`start_date`, `end_date`) plus optional
 *   times (`start_time`, `end_time`, "HH:MM"). No time means the start of
 *   the calendar's working day (for a start) or the end of it (for a
 *   finish), so a task without times is whole days and every engine gives
 *   exactly the answers it gave before.
 * - A time is stored only when it differs from the calendar's day start or
 *   end (`storedStartTime`, `storedFinishTime`): 08:00 on an 08:00–17:00
 *   day is no time at all.
 * - Engines work in **fractional working-day offsets** from an origin,
 *   which fit cpm.ts's exclusive end (finish = start + duration). The whole
 *   part is the working day (`workingDayAxis`); the fraction is the share of
 *   that day's working minutes done before the time (calendar working
 *   times from release H; a calendar without them has Project's standard
 *   day, 08:00–12:00 and 13:00–17:00 for 8 hours). Whole days stay
 *   integers.
 * - `toWorkOffset` turns a date and time into an offset; `fromWorkOffset`
 *   turns one back. A start lands on the next working minute (13:00 after
 *   lunch, not 12:00); a finish lands when the last minute is done (12:00
 *   before lunch). Offsets on a day boundary come back with no time.
 * - A part-day task keeps its **working minutes** when it moves
 *   (`finishAfter`, `startBefore`), so a 4 h job is 4 h on any day, even a
 *   half-day Friday. Whole-day tasks keep their working days, as before.
 * - **Lags** in hours (`lag_unit` "h") are kept exactly in `lag_hours` and
 *   reach the engines as working days: hours ÷ hours per day.
 */
import { formatIsoDate } from "@/lib/format";
import {
  addWorkMinutes,
  dayRanges,
  formatHm,
  parseHm,
  workMinutesBetween,
  type TimedWorkCalendar,
} from "@/lib/schedule/working-time";
import { workingDayAxis, type WorkCalendar, type WorkingDayAxis } from "@/lib/working-days";

const DAY_MINUTES = 24 * 60;
const DEFAULT_HPD = 8;
const EPS = 1e-9;

type Cal = WorkCalendar | TimedWorkCalendar | null | undefined;

// ------------------------------------------------------------------ times

/** "7:30", "07:30", "07:30:00" → "07:30". Null for anything else (and for 24:00). */
export function normalizeTime(raw: unknown): string | null {
  const m = parseHm(raw);
  if (m == null || m >= DAY_MINUTES) return null;
  return formatHm(m);
}

/** True when the task carries a time on either end. */
export function hasTimes(t: { start_time?: string | null; end_time?: string | null }): boolean {
  return Boolean(normalizeTime(t.start_time) || normalizeTime(t.end_time));
}

/** "2027-03-01 13:00" when a time is set, else the date; "—" without a date. */
export function withTime(date: string | null | undefined, time?: string | null): string {
  if (!date) return "—";
  const t = normalizeTime(time);
  return t ? `${formatIsoDate(date)}, ${t}` : formatIsoDate(date);
}

/** "2027-03-01" + "13:00" → "2027-03-01T13:00"; no time → the date. */
export function momentOf(date: string, time?: string | null): string {
  const t = normalizeTime(time);
  return t ? `${date.slice(0, 10)}T${t}` : date.slice(0, 10);
}

/** "2027-03-01T13:00" → { date, time }; a plain date has no time. */
export function splitMoment(moment: string): { date: string; time: string | null } {
  const date = moment.slice(0, 10);
  const time = moment.length > 10 ? normalizeTime(moment.slice(11, 16)) : null;
  return { date, time: time && time !== "00:00" ? time : null };
}

type Piece = { from: number; to: number };

function piecesOn(cal: Cal, date: string, hpd?: number | null): Piece[] {
  const out: Piece[] = [];
  for (const r of dayRanges(cal, date, hpd)) {
    const from = parseHm(r.from);
    const to = parseHm(r.to);
    if (from != null && to != null && to > from) out.push({ from, to });
  }
  return out.sort((a, b) => a.from - b.from);
}

/** When work starts on `date` ("08:00"); null on a day off. */
export function dayStartTime(cal: Cal, date: string, hpd?: number | null): string | null {
  const p = piecesOn(cal, date, hpd);
  return p.length ? formatHm(p[0]!.from) : null;
}

/** When work ends on `date` ("17:00"); null on a day off. */
export function dayEndTime(cal: Cal, date: string, hpd?: number | null): string | null {
  const p = piecesOn(cal, date, hpd);
  return p.length ? formatHm(p[p.length - 1]!.to) : null;
}

/** The start time worth storing: null when it is the day's start (or earlier, or a day off). */
export function storedStartTime(cal: Cal, date: string, time: string | null | undefined, hpd?: number | null) {
  const t = normalizeTime(time);
  if (!t) return null;
  const p = piecesOn(cal, date, hpd);
  if (!p.length) return null;
  const m = parseHm(t)!;
  return m <= p[0]!.from ? null : t;
}

/** The finish time worth storing: null when it is the day's end (or later, or a day off). */
export function storedFinishTime(cal: Cal, date: string, time: string | null | undefined, hpd?: number | null) {
  const t = normalizeTime(time);
  if (!t) return null;
  const p = piecesOn(cal, date, hpd);
  if (!p.length) return null;
  const m = parseHm(t)!;
  return m >= p[p.length - 1]!.to ? null : t;
}

// ------------------------------------------------------------------ clock

/** A calendar's working days and hours from an origin: what offsets count on. */
export type WorkClock = {
  axis: WorkingDayAxis;
  calendar: WorkCalendar | TimedWorkCalendar | null;
  /** Hours per day for a calendar without working times (8 when unset). */
  hoursPerDay: number;
  /** Working minutes on a date (cached). */
  dayMinutes(date: string): number;
};

function hpdOf(cal: Cal, hoursPerDay?: number | null): number {
  const own = (cal as TimedWorkCalendar | null | undefined)?.hoursPerDay;
  if (typeof hoursPerDay === "number" && hoursPerDay > 0) return hoursPerDay;
  if (typeof own === "number" && own > 0) return own;
  return DEFAULT_HPD;
}

/**
 * The clock offsets count on: working days from `origin` on `calendar`
 * (null = Monday–Friday less T&T holidays), with each day's hours.
 * Pass an existing `axis` to share one (auto-schedule keeps one per calendar).
 */
export function workClock(
  origin: string,
  calendar?: Cal,
  hoursPerDay?: number | null,
  axis?: WorkingDayAxis
): WorkClock {
  const cal = calendar ?? null;
  const hpd = hpdOf(cal, hoursPerDay);
  const cache = new Map<string, number>();
  return {
    axis: axis ?? workingDayAxis(origin.slice(0, 10), cal),
    calendar: cal,
    hoursPerDay: hpd,
    dayMinutes(date) {
      const d = date.slice(0, 10);
      let m = cache.get(d);
      if (m == null) {
        m = piecesOn(cal, d, hpd).reduce((n, p) => n + p.to - p.from, 0);
        cache.set(d, m);
      }
      return m;
    },
  };
}

/** Share of `date`'s working minutes done before `minute` (0–1); 0 on a day off. */
function fractionBefore(clock: WorkClock, date: string, minute: number): number {
  const total = clock.dayMinutes(date);
  if (total <= 0 || minute <= 0) return 0;
  if (minute >= DAY_MINUTES) return 1;
  const before = workMinutesBetween(clock.calendar, date, `${date}T${formatHm(minute)}`, clock.hoursPerDay);
  return Math.max(0, Math.min(1, before / total));
}

/**
 * A date and time as a working-day offset on the clock. No time = the start
 * of the date: the working days before it, exactly `axis.index(date)`, so
 * whole days stay integers. A time adds the share of that day's working
 * minutes done before it. A day off counts as the start of the next
 * working day.
 */
export function toWorkOffset(date: string, time: string | null | undefined, clock: WorkClock): number {
  const d = date.slice(0, 10);
  const base = clock.axis.index(d);
  const t = normalizeTime(time);
  if (!t) return base;
  return base + fractionBefore(clock, d, parseHm(t)!);
}

/**
 * A finish (the end of `date`'s work when there is no time) as an offset:
 * the exclusive end cpm.ts uses. A whole-day finish is the start of the
 * next day, exactly as auto-schedule counts it.
 */
export function finishOffset(date: string, time: string | null | undefined, clock: WorkClock): number {
  const t = normalizeTime(time);
  if (!t) return clock.axis.index(nextDay(date));
  return toWorkOffset(date, t, clock);
}

/** A moment on the clock: a date, and a time when it is not the day's boundary. */
export type WorkMoment = { date: string; time: string | null };

/**
 * An offset back to a date and time. `side` "start": a whole offset is the
 * start of that working day (no time) and a time lands on the next working
 * minute (13:00 after lunch). `side` "finish": a whole offset is the end of
 * the working day before it (no time) and a time is when the work is done
 * (12:00 before lunch). Offsets round to the minute.
 */
export function fromWorkOffset(offset: number, clock: WorkClock, side: "start" | "finish" = "start"): WorkMoment {
  let k = Math.floor(offset + EPS);
  const f = offset - k;
  const whole = (n: number): WorkMoment =>
    side === "start" ? { date: clock.axis.at(n), time: null } : { date: clock.axis.at(n - 1), time: null };
  if (f < EPS) return whole(k);
  const date = clock.axis.at(k);
  const total = clock.dayMinutes(date);
  const minutes = Math.round(f * total);
  if (total <= 0 || minutes <= 0) return whole(k);
  if (minutes >= total) {
    k += 1;
    return whole(k);
  }
  const at = addWorkMinutes(clock.calendar, date, minutes, clock.hoursPerDay);
  if (!at || at.slice(0, 10) !== date) return whole(k + 1);
  let minute = parseHm(at.slice(11, 16)) ?? 0;
  if (side === "start") {
    // On the end of a piece: the next piece's start.
    const pieces = piecesOn(clock.calendar, date, clock.hoursPerDay);
    const i = pieces.findIndex((p) => p.to === minute);
    if (i >= 0 && pieces[i + 1]) minute = pieces[i + 1]!.from;
  }
  return { date, time: formatHm(minute) };
}

/** Working minutes from `from` to `to` (moments), on the clock's calendar. */
export function clockMinutesBetween(clock: WorkClock, from: string, to: string): number {
  return workMinutesBetween(clock.calendar, from, to, clock.hoursPerDay);
}

/** The offset `minutes` working minutes after (before, when negative) `offset`. */
function addMinutesAt(clock: WorkClock, offset: number, minutes: number, side: "start" | "finish"): number {
  const m = fromWorkOffset(offset, clock, side);
  const from = side === "finish" && !m.time ? nextDay(m.date) : momentOf(m.date, m.time);
  const at = addWorkMinutes(clock.calendar, from, minutes, clock.hoursPerDay);
  if (!at) return offset + minutes / (clock.hoursPerDay * 60);
  const s = splitMoment(at);
  // Midnight is the start of that day.
  return s.time ? toWorkOffset(s.date, s.time, clock) : clock.axis.index(s.date);
}

/** Where a task of `minutes` working minutes finishes when it starts at `start` (offsets). */
export function finishAfter(clock: WorkClock, start: number, minutes: number): number {
  if (minutes <= 0) return start;
  return addMinutesAt(clock, start, minutes, "start");
}

/** Where a task of `minutes` working minutes starts when it finishes at `finish` (offsets). */
export function startBefore(clock: WorkClock, finish: number, minutes: number): number {
  if (minutes <= 0) return finish;
  return addMinutesAt(clock, finish, -minutes, "finish");
}

// --------------------------------------------------------------- task span

export type TimedSpan = {
  start: string | null;
  finish: string | null;
  start_time?: string | null;
  end_time?: string | null;
};

/**
 * A task's start and exclusive finish as offsets on the clock. A finish
 * before the start reads as the start.
 */
export function spanOffsets(t: TimedSpan, clock: WorkClock): { start: number; finish: number } | null {
  if (!t.start) return null;
  const s = toWorkOffset(t.start, t.start_time, clock);
  const finishDate = t.finish && t.finish.slice(0, 10) >= t.start.slice(0, 10) ? t.finish : t.start;
  const f = finishOffset(finishDate, t.finish ? t.end_time : null, clock);
  return { start: s, finish: Math.max(s, f) };
}

/** Working days from start to finish, fractional for a part-day task. */
export function spanWorkDays(t: TimedSpan, clock: WorkClock): number {
  const o = spanOffsets(t, clock);
  return o ? o.finish - o.start : 0;
}

/** Working minutes from a task's start to its finish. */
export function spanWorkMinutes(t: TimedSpan, clock: WorkClock): number {
  if (!t.start) return 0;
  const finishDate = t.finish && t.finish.slice(0, 10) >= t.start.slice(0, 10) ? t.finish : t.start;
  const end = normalizeTime(t.end_time) && t.finish ? momentOf(finishDate, t.end_time) : nextDay(finishDate);
  return Math.max(0, clockMinutesBetween(clock, momentOf(t.start, t.start_time), end));
}

/**
 * Dates and stored times for a task placed at offsets (start, exclusive
 * finish): the times only when they are not the day's boundaries.
 */
export function placeOffsets(
  clock: WorkClock,
  start: number,
  finish: number
): { start: string; finish: string; start_time: string | null; end_time: string | null } {
  const s = fromWorkOffset(start, clock, "start");
  const f = fromWorkOffset(Math.max(start, finish), clock, "finish");
  // A zero-length piece of work at a boundary: finish on the start's day.
  if (f.date < s.date) return { start: s.date, finish: s.date, start_time: s.time, end_time: s.time };
  return { start: s.date, finish: f.date, start_time: s.time, end_time: f.time };
}

// --------------------------------------------------------------- durations

export type ParsedDuration = { days: number; hours: number; unit: "d" | "h" };

/**
 * "4h", "4 h", "4 hrs", "1.5d", "2 days", "3" (days) → working days and
 * hours (days × hours per day). Null when it is not a duration.
 */
export function parseDuration(raw: string, hoursPerDay?: number | null): ParsedDuration | null {
  const hpd = typeof hoursPerDay === "number" && hoursPerDay > 0 ? hoursPerDay : DEFAULT_HPD;
  const m = /^\s*(-?\d+(?:[.,]\d+)?)\s*(h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks)?\s*$/i.exec(raw ?? "");
  if (!m) return null;
  const n = Number(m[1]!.replace(",", "."));
  if (!Number.isFinite(n)) return null;
  const u = (m[2] ?? "d").toLowerCase();
  if (u.startsWith("h")) return { days: n / hpd, hours: n, unit: "h" };
  const days = u.startsWith("w") ? n * 5 : n;
  return { days, hours: days * hpd, unit: "d" };
}

/**
 * Elapsed time typed as "3ed", "12eh", "2ew" or "1emo" (1.36): hours of
 * clock time (a week is 7 days, a month 30), and the unit to show it in
 * ("eh" for hours, "ed" otherwise). Null when it is not elapsed time.
 */
export function parseElapsed(raw: string): { hours: number; unit: "ed" | "eh" } | null {
  const m = /^\s*([-+−]?\d+(?:[.,]\d+)?)\s*(eh|ehr|ehrs|ehours?|ed|edays?|ew|ewks?|eweeks?|emo|emons?|emonths?)\s*$/i.exec(raw ?? "");
  if (!m) return null;
  const n = Number(m[1]!.replace(",", ".").replace("−", "-"));
  if (!Number.isFinite(n)) return null;
  const u = m[2]!.toLowerCase();
  const per = u.startsWith("eh") ? 1 : u.startsWith("ew") ? 168 : u.startsWith("emo") ? 720 : 24;
  return { hours: Math.round(n * per * 100) / 100, unit: u.startsWith("eh") ? "eh" : "ed" };
}

function trimNum(n: number, places = 2): string {
  const f = 10 ** places;
  return String(Math.round(n * f) / f);
}

/** "4h", "1.5d", "3 days", "1 day": whole days as before, part days in hours or decimal days. */
export function formatDuration(days: number, hoursPerDay?: number | null): string {
  const hpd = typeof hoursPerDay === "number" && hoursPerDay > 0 ? hoursPerDay : DEFAULT_HPD;
  if (!Number.isFinite(days)) return "";
  const whole = Math.round(days);
  if (Math.abs(days - whole) < 1e-6) return `${whole} day${whole === 1 ? "" : "s"}`;
  if (Math.abs(days) < 1) return `${trimNum(days * hpd)}h`;
  return `${trimNum(days)}d`;
}

/** "4 hours", "1 hour", "30 min" for a reason or a hint. */
export function hoursWords(hours: number): string {
  const h = Math.abs(hours);
  if (h < 1 - 1e-6) {
    const min = Math.round(h * 60);
    return `${min} min`;
  }
  const t = trimNum(h);
  return `${t} hour${t === "1" ? "" : "s"}`;
}

// ------------------------------------------------------------------- lags

export type LagLike = {
  lag_days?: number | null;
  lag_unit?: string | null;
  lag_hours?: number | null;
};

/** True when the link's lag was given in hours. */
export function isHourLag(l: LagLike): boolean {
  return l.lag_unit === "h" && typeof l.lag_hours === "number" && Number.isFinite(l.lag_hours);
}

/**
 * An elapsed lag (1.36: "ed", "eh"): its calendar days (fractional for
 * hours, − for a lead), from `lag_hours`, which holds it exactly. Null when
 * the lag is in working time. `lag_days` keeps a working-day estimate
 * (5 of every 7 days) for the engines that move whole working days.
 */
export function elapsedLagDays(l: LagLike): number | null {
  if (l.lag_unit !== "ed" && l.lag_unit !== "eh") return null;
  if (typeof l.lag_hours !== "number" || !Number.isFinite(l.lag_hours)) return null;
  return l.lag_hours / 24;
}

/** A working-day estimate of an elapsed lag, for `lag_days`. */
export function elapsedWorkingEstimate(hours: number): number {
  return Math.round(((hours / 24) * 5) / 7) || 0;
}

/** The lag in working days for the engines: hours ÷ hours per day for an hour lag. */
export function linkLagDays(l: LagLike, hoursPerDay?: number | null): number | null {
  if (isHourLag(l)) {
    const hpd = typeof hoursPerDay === "number" && hoursPerDay > 0 ? hoursPerDay : DEFAULT_HPD;
    return l.lag_hours! / hpd;
  }
  return l.lag_days ?? null;
}

/** "+4h", "−2d", "+3ed", "" for no lag: hours when the lag was given in hours. */
export function formatLag(l: LagLike): string {
  const elapsed = elapsedLagDays(l);
  if (elapsed != null) {
    const h = l.lag_hours!;
    if (!h) return "";
    const sign = h > 0 ? "+" : "−";
    return l.lag_unit === "ed" && Math.abs(h / 24 - Math.round(h / 24)) < 1e-9
      ? `${sign}${Math.abs(Math.round(h / 24))}ed`
      : `${sign}${trimNum(Math.abs(h))}eh`;
  }
  if (isHourLag(l)) {
    const h = l.lag_hours!;
    if (!h) return "";
    return `${h > 0 ? "+" : "−"}${trimNum(Math.abs(h))}h`;
  }
  const d = l.lag_days ?? 0;
  if (!d) return "";
  return `${d > 0 ? "+" : "−"}${Math.abs(d)}d`;
}

/**
 * A lag typed as "4h", "-2", "1.5d" → what to store: whole days
 * (`lag_unit` null) or hours (`lag_unit` "h", `lag_days` the nearest whole
 * days). Null when it is not a lag.
 */
export function parseLag(
  raw: string,
  hoursPerDay?: number | null
): { lag_days: number; lag_unit: "h" | "ed" | "eh" | null; lag_hours: number | null } | null {
  const e = parseElapsed(raw);
  if (e) return { lag_days: elapsedWorkingEstimate(e.hours), lag_unit: e.unit, lag_hours: e.hours };
  const p = parseDuration(raw, hoursPerDay);
  if (!p) return null;
  if (p.unit === "h" || Math.abs(p.days - Math.round(p.days)) > 1e-6) {
    const hours = Math.round(p.hours * 100) / 100;
    return { lag_days: Math.round(p.days), lag_unit: "h", lag_hours: hours };
  }
  return { lag_days: Math.round(p.days), lag_unit: null, lag_hours: null };
}

// ----------------------------------------------------------------- labels

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "Mon 7 Dec 13:00" (the time only when set; the year with `year`). */
export function momentLabel(date: string, time?: string | null, opts: { year?: boolean } = {}): string {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  const wd = new Date(`${date.slice(0, 10)}T12:00:00Z`).getUTCDay();
  const t = normalizeTime(time);
  return `${WEEKDAYS[wd]} ${d} ${MONTHS[(m ?? 1) - 1]}${opts.year ? ` ${y}` : ""}${t ? ` ${t}` : ""}`;
}

// ------------------------------------------------------------------- Gantt

/**
 * Where a time sits inside its day for the Gantt, 0–1. Day zoom (`work`):
 * the share of the day's working minutes done before it, so a half-day job
 * fills half the day's column. Hours zoom (`clock`): the time of day.
 */
export function dayFraction(
  date: string,
  time: string | null | undefined,
  mode: "work" | "clock",
  calendar?: Cal,
  hoursPerDay?: number | null
): number {
  const t = normalizeTime(time);
  if (!t) return 0;
  const minute = parseHm(t)!;
  if (mode === "clock") return minute / DAY_MINUTES;
  const clock = workClock(date, calendar, hoursPerDay);
  return fractionBefore(clock, date.slice(0, 10), minute);
}

/** A start's fraction (0 with no time) and a finish's (1 with no time) inside their days. */
export function barFractions(
  t: TimedSpan,
  mode: "work" | "clock",
  calendar?: Cal,
  hoursPerDay?: number | null
): { start: number; end: number } {
  const start = t.start && normalizeTime(t.start_time)
    ? mode === "clock"
      ? dayFraction(t.start, t.start_time, "clock")
      : dayFraction(t.start, t.start_time, "work", calendar, hoursPerDay)
    : mode === "clock" && t.start
      ? (parseHm(dayStartTime(calendar, t.start, hoursPerDay) ?? "00:00") ?? 0) / DAY_MINUTES
      : 0;
  const fin = t.finish ?? t.start;
  const end = fin && normalizeTime(t.end_time)
    ? mode === "clock"
      ? dayFraction(fin, t.end_time, "clock")
      : dayFraction(fin, t.end_time, "work", calendar, hoursPerDay)
    : mode === "clock" && fin
      ? (parseHm(dayEndTime(calendar, fin, hoursPerDay) ?? "24:00") ?? DAY_MINUTES) / DAY_MINUTES
      : 1;
  return { start, end: end <= 0 ? 1 : end };
}

// ----------------------------------------------------------------- helpers

function nextDay(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
