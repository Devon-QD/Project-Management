/**
 * Recurring tasks (release E). Pure: no stores, no clock.
 *
 * A recurring task is a summary task whose subtasks are its occurrences, as
 * in Microsoft Project. This module turns a pattern into occurrence dates on
 * the project calendar, explains every holiday move or skip in words, and
 * plans what a pattern change does to the occurrences that already exist.
 *
 * - Daily: every K days, or every K working days.
 * - Weekly: every K weeks on chosen weekdays (weeks run Monday to Sunday).
 * - Monthly: every K months on day N (a short month uses its last day), or
 *   on the Nth weekday ("2nd Tuesday", "last Friday"; a month with no 5th
 *   Friday has no occurrence and says so).
 * - Ends after N occurrences (N tasks are made) or by a date.
 * - A date that lands on a non-working day moves to the next working day,
 *   or is skipped. A move that would reach the next occurrence's date is
 *   skipped instead, so two occurrences never share a day.
 *
 * Editing never loses history (unlike Project, which rebuilds the series):
 * only occurrences that are still in the future and untouched (not started,
 * no comments, no links from other tasks) are moved, renumbered or removed.
 */

import { isWorkingDay, nonWorkingReason, type WorkCalendar } from "@/lib/working-days";

export const RECURRENCE_FREQUENCIES = ["daily", "weekly", "monthly"] as const;
export type RecurrenceFrequency = (typeof RECURRENCE_FREQUENCIES)[number];

export const NON_WORKING_RULES = ["next", "skip"] as const;
/** What happens to a date that lands on a non-working day. */
export type NonWorkingRule = (typeof NON_WORKING_RULES)[number];

/** 1st–4th, 5th (months without one are skipped) or -1 = last. */
export type MonthNth = 1 | 2 | 3 | 4 | 5 | -1;

export type MonthlyRule =
  | { mode: "day"; day: number }
  | { mode: "nth"; nth: MonthNth; weekday: number };

export type RecurrenceEnd =
  | { kind: "count"; count: number }
  | { kind: "until"; date: string };

export type RecurrencePattern = {
  frequency: RecurrenceFrequency;
  /** Every K days / weeks / months (1 = every one). */
  interval: number;
  /** Daily only: count working days instead of calendar days. */
  workdaysOnly?: boolean;
  /** Weekly only: 0 = Sunday … 6 = Saturday. */
  weekdays?: number[];
  /** Monthly only. */
  monthly?: MonthlyRule;
  /** First possible date (YYYY-MM-DD). */
  start: string;
  end: RecurrenceEnd;
  /** Working days each occurrence lasts (1 = a one-day task). */
  durationDays: number;
  nonWorking: NonWorkingRule;
};

/** A calendar whose holidays may carry names ("Corpus Christi"). */
export type RecurrenceCalendar = {
  weekdays: WorkCalendar["weekdays"];
  exceptions: { date: string; working: boolean; name?: string | null }[];
} | null;

export type OccurrenceMove = {
  /** The date the pattern landed on. */
  from: string;
  /** Where the occurrence went. */
  to: string;
  /** Why `from` is not worked: the holiday's name, or "weekend". */
  reason: string;
};

export type SkippedDate = {
  date: string;
  reason: string;
};

export type Occurrence = {
  /** 1-based position in the series. */
  index: number;
  start: string;
  finish: string;
  moved: OccurrenceMove | null;
};

export type RecurrenceResult = {
  occurrences: Occurrence[];
  skipped: SkippedDate[];
  /** The series hit MAX_OCCURRENCES (or the scan cap) before its end. */
  truncated: boolean;
};

export const MAX_OCCURRENCES = 500;
export const MAX_INTERVAL = 99;
export const MAX_DURATION_DAYS = 60;
/** Furthest a series may run from its start (years). */
export const MAX_SPAN_YEARS = 10;
/** Nominal dates looked at before giving up (daily for 10 years ≈ 3,653). */
const MAX_SCAN = 4_000;
/** A move looks this many days ahead for a working day. */
const MAX_MOVE_DAYS = 60;

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAY_LONG = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const MONTH_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const MONTH_SHORT = MONTH_LONG.map((m) => m.slice(0, 3));
const NTH_WORD: Record<string, string> = {
  "1": "1st",
  "2": "2nd",
  "3": "3rd",
  "4": "4th",
  "5": "5th",
  "-1": "last",
};

// ------------------------------------------------------------- date maths

function parts(iso: string) {
  return {
    y: Number(iso.slice(0, 4)),
    m: Number(iso.slice(5, 7)),
    d: Number(iso.slice(8, 10)),
  };
}

function fmt(y: number, m: number, d: number) {
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function addDaysIso(iso: string, days: number): string {
  const t = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday. */
export function weekdayOf(iso: string): number {
  return new Date(`${iso.slice(0, 10)}T12:00:00Z`).getUTCDay();
}

function daysInMonth(y: number, m: number) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Monday of the week `iso` is in. */
function mondayOf(iso: string) {
  return addDaysIso(iso, -((weekdayOf(iso) + 6) % 7));
}

function isIsoDate(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const { y, m, d } = parts(v);
  return m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
}

/** "Tue 9 Jun 2026". */
export function formatRecurrenceDate(iso: string, opts: { year?: boolean } = {}) {
  const { y, m, d } = parts(iso);
  return `${WEEKDAY_SHORT[weekdayOf(iso)]} ${d} ${MONTH_SHORT[m - 1]}${opts.year === false ? "" : ` ${y}`}`;
}

/** Working-day finish of an occurrence that starts on `start`. */
export function occurrenceFinish(
  start: string,
  durationDays: number,
  calendar: RecurrenceCalendar
): string {
  const days = Math.max(1, Math.round(durationDays));
  let cur = start;
  let count = isWorkingDay(cur, calendar) ? 1 : 0;
  for (let guard = 0; count < days && guard < 3_660; guard++) {
    cur = addDaysIso(cur, 1);
    if (isWorkingDay(cur, calendar)) count += 1;
  }
  return cur;
}

// ------------------------------------------------------------- validation

/** Plain-words problem with a pattern, or null when it can be generated. */
export function recurrenceProblem(p: RecurrencePattern): string | null {
  if (!RECURRENCE_FREQUENCIES.includes(p.frequency)) return "Pick daily, weekly or monthly.";
  if (!Number.isInteger(p.interval) || p.interval < 1 || p.interval > MAX_INTERVAL) {
    return `Repeat every 1 to ${MAX_INTERVAL}.`;
  }
  if (!isIsoDate(p.start)) return "Give the first date.";
  if (!Number.isInteger(p.durationDays) || p.durationDays < 1 || p.durationDays > MAX_DURATION_DAYS) {
    return `Each occurrence lasts 1 to ${MAX_DURATION_DAYS} working days.`;
  }
  if (!NON_WORKING_RULES.includes(p.nonWorking)) return "Choose what happens on holidays.";
  if (p.frequency === "weekly") {
    const days = p.weekdays ?? [];
    if (!days.length) return "Pick at least one weekday.";
    if (days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) return "Weekdays run Sunday (0) to Saturday (6).";
  }
  if (p.frequency === "monthly") {
    const r = p.monthly;
    if (!r) return "Pick a day of the month.";
    if (r.mode === "day") {
      if (!Number.isInteger(r.day) || r.day < 1 || r.day > 31) return "Day of the month is 1 to 31.";
    } else if (r.mode === "nth") {
      if (![1, 2, 3, 4, 5, -1].includes(r.nth)) return "Pick 1st, 2nd, 3rd, 4th, 5th or last.";
      if (!Number.isInteger(r.weekday) || r.weekday < 0 || r.weekday > 6) return "Pick a weekday.";
    } else {
      return "Pick a day of the month.";
    }
  }
  if (p.end.kind === "count") {
    if (!Number.isInteger(p.end.count) || p.end.count < 1 || p.end.count > MAX_OCCURRENCES) {
      return `End after 1 to ${MAX_OCCURRENCES} occurrences.`;
    }
  } else if (p.end.kind === "until") {
    if (!isIsoDate(p.end.date)) return "Give the end date.";
    if (p.end.date < p.start) return "The end date is before the first date.";
    if (parts(p.end.date).y - parts(p.start).y > MAX_SPAN_YEARS) {
      return `A series can run for up to ${MAX_SPAN_YEARS} years.`;
    }
  } else {
    return "Choose how the series ends.";
  }
  return null;
}

// ------------------------------------------------------------- nominal dates

type Nominal = { date: string } | { date: null; skip: SkippedDate };

/**
 * The dates the pattern lands on, in order, before holidays are looked at.
 * A monthly "5th Friday" in a month without one yields a skip instead.
 */
function* nominalDates(p: RecurrencePattern, calendar: RecurrenceCalendar): Generator<Nominal> {
  const k = p.interval;
  const limit = `${parts(p.start).y + MAX_SPAN_YEARS}${p.start.slice(4)}`;
  if (p.frequency === "daily") {
    if (p.workdaysOnly) {
      let cur = p.start;
      let guard = 0;
      while (!isWorkingDay(cur, calendar) && guard++ < MAX_MOVE_DAYS) cur = addDaysIso(cur, 1);
      while (cur <= limit) {
        yield { date: cur };
        let n = 0;
        for (let g = 0; n < k && g < MAX_MOVE_DAYS * k; g++) {
          cur = addDaysIso(cur, 1);
          if (isWorkingDay(cur, calendar)) n += 1;
        }
        if (n < k) return;
      }
      return;
    }
    for (let cur = p.start; cur <= limit; cur = addDaysIso(cur, k)) yield { date: cur };
    return;
  }
  if (p.frequency === "weekly") {
    // Monday-first order within each week.
    const days = [...new Set(p.weekdays ?? [])].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
    if (!days.length) return;
    for (let week = mondayOf(p.start); week <= limit; week = addDaysIso(week, 7 * k)) {
      for (const wd of days) {
        const date = addDaysIso(week, (wd + 6) % 7);
        if (date >= p.start) yield { date };
      }
    }
    return;
  }
  const rule = p.monthly;
  if (!rule) return;
  const s = parts(p.start);
  for (let i = 0; ; i += k) {
    const total = s.y * 12 + (s.m - 1) + i;
    const y = Math.floor(total / 12);
    const m = (total % 12) + 1;
    const first = fmt(y, m, 1);
    if (first > limit) return;
    const dim = daysInMonth(y, m);
    if (rule.mode === "day") {
      const date = fmt(y, m, Math.min(rule.day, dim));
      if (date >= p.start) yield { date };
      continue;
    }
    const firstWd = weekdayOf(first);
    const firstMatch = 1 + ((rule.weekday - firstWd + 7) % 7);
    let day: number;
    if (rule.nth === -1) {
      day = firstMatch + 7 * Math.floor((dim - firstMatch) / 7);
    } else {
      day = firstMatch + 7 * (rule.nth - 1);
      if (day > dim) {
        if (fmt(y, m, dim) >= p.start) {
          yield {
            date: null,
            skip: {
              date: first,
              reason: `${MONTH_LONG[m - 1]} ${y} has no ${NTH_WORD[String(rule.nth)]} ${WEEKDAY_LONG[rule.weekday]}`,
            },
          };
        }
        continue;
      }
    }
    const date = fmt(y, m, day);
    if (date >= p.start) yield { date };
  }
}

// ------------------------------------------------------------- generation

/**
 * Occurrence dates for a pattern on the project calendar. With "ends after
 * N", N occurrences are made: skipped dates do not count.
 */
export function generateOccurrences(
  p: RecurrencePattern,
  calendar: RecurrenceCalendar = null
): RecurrenceResult {
  const occurrences: Occurrence[] = [];
  const skipped: SkippedDate[] = [];
  if (recurrenceProblem(p)) return { occurrences, skipped, truncated: false };
  const wanted = p.end.kind === "count" ? p.end.count : MAX_OCCURRENCES;
  const until = p.end.kind === "until" ? p.end.date : null;
  const it = nominalDates(p, calendar);
  let scanned = 0;
  let truncated = false;

  // The next dated nominal, with the "no 5th Friday" months before it.
  type Step = { date: string; before: SkippedDate[] };
  const nextStep = (): Step | null => {
    const before: SkippedDate[] = [];
    for (;;) {
      if (scanned >= MAX_SCAN) {
        truncated = true;
        return null;
      }
      scanned += 1;
      const n = it.next();
      if (n.done) return null;
      if (n.value.date === null) before.push(n.value.skip);
      else return { date: n.value.date, before };
    }
  };

  let cur = nextStep();
  while (cur) {
    if (until && cur.date > until) {
      skipped.push(...cur.before.filter((s) => s.date <= until));
      break;
    }
    if (occurrences.length >= wanted) {
      // Ran out of room before the end date.
      if (until) truncated = true;
      break;
    }
    skipped.push(...cur.before);
    const date = cur.date;
    // Peek one ahead so a move never runs into the next occurrence.
    const after = nextStep();
    const nextDate = after && (!until || after.date <= until) ? after.date : null;
    const last = occurrences[occurrences.length - 1]?.start ?? null;
    const reason = nonWorkingReason(date, calendar);
    if (!reason) {
      if (!last || date > last) {
        occurrences.push({
          index: occurrences.length + 1,
          start: date,
          finish: occurrenceFinish(date, p.durationDays, calendar),
          moved: null,
        });
      }
    } else if (p.nonWorking === "skip") {
      skipped.push({ date, reason });
    } else {
      let to = addDaysIso(date, 1);
      for (let g = 0; !isWorkingDay(to, calendar) && g < MAX_MOVE_DAYS; g++) to = addDaysIso(to, 1);
      if (!isWorkingDay(to, calendar)) {
        skipped.push({ date, reason: `${reason}; no working day follows` });
      } else if ((nextDate && to >= nextDate) || (last && to <= last)) {
        skipped.push({
          date,
          reason: `${reason}; ${formatRecurrenceDate(to, { year: false })} already has one`,
        });
      } else {
        occurrences.push({
          index: occurrences.length + 1,
          start: to,
          finish: occurrenceFinish(to, p.durationDays, calendar),
          moved: { from: date, to, reason },
        });
      }
    }
    cur = after;
  }
  if (p.end.kind === "count" && occurrences.length < wanted) truncated = true;
  return { occurrences, skipped, truncated };
}

// ------------------------------------------------------------- words

/** "Moved to Fri: Corpus Christi". */
export function moveText(m: Pick<OccurrenceMove, "to" | "reason">): string {
  return `Moved to ${WEEKDAY_SHORT[weekdayOf(m.to)]}: ${m.reason}`;
}

/** "Skipped Thu 25 Dec 2025: Christmas Day". */
export function skipText(s: SkippedDate): string {
  return `Skipped ${formatRecurrenceDate(s.date)}: ${s.reason}`;
}

function listWords(words: string[]) {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** "Every 2 weeks on Mon and Thu, 10 times" and the like. */
export function patternText(p: RecurrencePattern): string {
  const k = p.interval;
  let head: string;
  if (p.frequency === "daily") {
    const unit = p.workdaysOnly ? "working day" : "day";
    head = k === 1 ? `Every ${unit}` : `Every ${k} ${unit}s`;
  } else if (p.frequency === "weekly") {
    const days = [...new Set(p.weekdays ?? [])]
      .sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))
      .map((d) => WEEKDAY_SHORT[d]!);
    head = `${k === 1 ? "Every week" : `Every ${k} weeks`} on ${listWords(days)}`;
  } else {
    const r = p.monthly;
    const on =
      r?.mode === "day"
        ? `day ${r.day}`
        : r
          ? `the ${NTH_WORD[String(r.nth)]} ${WEEKDAY_SHORT[r.weekday]}`
          : "?";
    head = `${k === 1 ? "Every month" : `Every ${k} months`} on ${on}`;
  }
  const end =
    p.end.kind === "count"
      ? `${p.end.count} time${p.end.count === 1 ? "" : "s"}`
      : `until ${formatRecurrenceDate(p.end.date)}`;
  const dur = p.durationDays === 1 ? "" : `, ${p.durationDays} working days each`;
  return `${head}, ${end}${dur}`;
}

// ------------------------------------------------------------- editing

/** An occurrence task as it stands now. */
export type ExistingOccurrence = {
  id: string;
  title: string;
  index: number | null;
  start: string | null;
  finish: string | null;
  status: string;
  progress: number;
  actualStart?: string | null;
  actualFinish?: string | null;
  /** Comments, pulses or requests on it. */
  hasActivity?: boolean;
  /** Another live task links to it. */
  hasSuccessors?: boolean;
  /** A meeting note was made for it. */
  hasNote?: boolean;
};

/** Why an occurrence is kept as it is. */
export type KeepReason =
  | "started"
  | "finished"
  | "past"
  | "cancelled"
  | "activity"
  | "linked"
  | "note"
  | "unchanged";

export const KEEP_REASON_WORDS: Record<KeepReason, string> = {
  started: "started",
  finished: "finished",
  past: "past",
  cancelled: "cancelled or N/A",
  activity: "has comments",
  linked: "other tasks link to it",
  note: "has meeting notes",
  unchanged: "unchanged",
};

/**
 * Why an occurrence must not be touched by a pattern change, or null when
 * it is still future and untouched (free to move or remove).
 */
export function occurrenceLock(o: ExistingOccurrence, from: string): KeepReason | null {
  if (o.status === "done" || o.progress >= 100 || o.actualFinish) return "finished";
  if (o.progress > 0 || o.actualStart || o.status === "in_progress") return "started";
  if (o.status === "cancelled" || o.status === "na") return "cancelled";
  if (!o.start || o.start < from) return "past";
  if (o.hasActivity) return "activity";
  if (o.hasSuccessors) return "linked";
  if (o.hasNote) return "note";
  return null;
}

export type PlanAdd = {
  index: number;
  title: string;
  start: string;
  finish: string;
  moved: OccurrenceMove | null;
};

export type PlanUpdate = {
  id: string;
  /** Only the fields that change. */
  title?: string;
  index?: number;
  finish?: string;
};

export type PlanKeep = {
  id: string;
  title: string;
  start: string | null;
  reason: KeepReason;
};

export type RecurrencePlan = {
  add: PlanAdd[];
  remove: { id: string; title: string; start: string | null }[];
  keep: PlanKeep[];
  update: PlanUpdate[];
  /** Holiday moves among the occurrences added or kept in step. */
  moves: OccurrenceMove[];
  skipped: SkippedDate[];
  truncated: boolean;
  /** First start and last finish of the series after the change. */
  span: { start: string; finish: string } | null;
};

/** "Site meeting 7" → its number, when the title is the series' own. */
function autoNumber(title: string, base: string): number | null {
  const m = /^(.*) (\d+)$/.exec(title.trim());
  if (!m || m[1]!.trim().toLowerCase() !== base.trim().toLowerCase()) return null;
  return Number(m[2]);
}

export function occurrenceTitle(base: string, index: number) {
  return `${base.trim()} ${index}`.slice(0, 200);
}

/**
 * What applying `generated` to a series does. Occurrences that are locked
 * (`occurrenceLock`) stay exactly as they are and hold their dates; free
 * ones matching a new date are kept (finish, number and title brought in
 * line); other free ones go; new dates on or after `from` are added. With
 * `from` null (a new series) every generated date is added.
 *
 * Numbers: locked occurrences keep theirs; the rest follow on in date order.
 * A title is renamed only while it is still the series' own ("Site meeting 4").
 */
export function planRecurrenceChange(input: {
  existing: ExistingOccurrence[];
  generated: RecurrenceResult;
  /** Regenerate from this date (today); null = a new series. */
  from: string | null;
  /** The series' name now, and before the change. */
  title: string;
  previousTitle?: string;
}): RecurrencePlan {
  const from = input.from ?? "0000-01-01";
  const base = input.title;
  const prevBase = input.previousTitle ?? base;
  const keep: PlanKeep[] = [];
  const free: ExistingOccurrence[] = [];
  for (const o of input.existing) {
    const reason = occurrenceLock(o, from);
    if (reason) keep.push({ id: o.id, title: o.title, start: o.start, reason });
    else free.push(o);
  }
  const lockedDates = new Set(
    input.existing.filter((o) => keep.some((k) => k.id === o.id)).map((o) => o.start)
  );
  const targets = input.generated.occurrences.filter(
    (g) => g.start >= from && !lockedDates.has(g.start)
  );
  const freeByStart = new Map<string, ExistingOccurrence>();
  for (const o of free) if (o.start && !freeByStart.has(o.start)) freeByStart.set(o.start, o);

  type Slot = { start: string; finish: string; moved: OccurrenceMove | null; match: ExistingOccurrence | null };
  const slots: Slot[] = targets.map((g) => {
    const match = freeByStart.get(g.start) ?? null;
    if (match) freeByStart.delete(g.start);
    return { start: g.start, finish: g.finish, moved: g.moved, match };
  });
  const matched = new Set(slots.map((s) => s.match?.id).filter(Boolean));
  const remove = free
    .filter((o) => !matched.has(o.id))
    .map((o) => ({ id: o.id, title: o.title, start: o.start }));

  const lockedMax = Math.max(
    0,
    ...input.existing
      .filter((o) => keep.some((k) => k.id === o.id))
      .map((o) => o.index ?? 0)
  );
  const add: PlanAdd[] = [];
  const update: PlanUpdate[] = [];
  slots
    .sort((a, b) => a.start.localeCompare(b.start))
    .forEach((s, i) => {
      const index = lockedMax + i + 1;
      if (!s.match) {
        add.push({ index, title: occurrenceTitle(base, index), start: s.start, finish: s.finish, moved: s.moved });
        return;
      }
      const o = s.match;
      const patch: PlanUpdate = { id: o.id };
      if (o.index !== index) patch.index = index;
      const own = autoNumber(o.title, prevBase);
      if (own != null && own === (o.index ?? own)) {
        const title = occurrenceTitle(base, index);
        if (title !== o.title) patch.title = title;
      }
      if (o.finish !== s.finish) patch.finish = s.finish;
      if (Object.keys(patch).length > 1) update.push(patch);
      keep.push({ id: o.id, title: patch.title ?? o.title, start: o.start, reason: "unchanged" });
    });

  const starts: string[] = [];
  const finishes: string[] = [];
  for (const k of keep) {
    const o = input.existing.find((x) => x.id === k.id);
    if (!o) continue;
    if (o.start) starts.push(o.start);
    const u = update.find((x) => x.id === o.id);
    const f = u?.finish ?? o.finish;
    if (f) finishes.push(f);
  }
  for (const a of add) {
    starts.push(a.start);
    finishes.push(a.finish);
  }
  starts.sort();
  finishes.sort();
  return {
    add,
    remove,
    keep: keep.sort((a, b) => (a.start ?? "").localeCompare(b.start ?? "")),
    update,
    moves: slots.filter((s) => s.moved).map((s) => s.moved!),
    skipped: input.generated.skipped.filter((s) => s.date >= from),
    truncated: input.generated.truncated,
    span: starts.length ? { start: starts[0]!, finish: finishes[finishes.length - 1] ?? starts[0]! } : null,
  };
}

/**
 * "Adds 3, removes 2, keeps 6 (started)". Unchanged occurrences are not
 * counted as kept: they stay because the new pattern still wants them.
 */
export function planSummaryText(plan: RecurrencePlan): string {
  const held = plan.keep.filter((k) => k.reason !== "unchanged");
  const unchanged = plan.keep.length - held.length;
  const counts = new Map<KeepReason, number>();
  for (const k of held) counts.set(k.reason, (counts.get(k.reason) ?? 0) + 1);
  const why =
    counts.size === 1
      ? KEEP_REASON_WORDS[[...counts.keys()][0]!]
      : [...counts.entries()].map(([r, n]) => `${n} ${KEEP_REASON_WORDS[r]}`).join(", ");
  const parts = [`Adds ${plan.add.length}`, `removes ${plan.remove.length}`];
  if (held.length) parts.push(`keeps ${held.length} (${why})`);
  else parts.push("keeps 0");
  let text = parts.join(", ");
  if (unchanged) text += `; ${unchanged} stay${unchanged === 1 ? "s" : ""} as ${unchanged === 1 ? "it is" : "they are"}`;
  return text;
}

// ------------------------------------------------------------- storage shape

/** Microsoft Project's weekday bits: Sunday = 1, Monday = 2 … Saturday = 64. */
export function weekdaysToMask(days: readonly number[]): number {
  let mask = 0;
  for (const d of days) if (Number.isInteger(d) && d >= 0 && d <= 6) mask |= 1 << d;
  return mask;
}

export function maskToWeekdays(mask: number | null | undefined): number[] {
  const out: number[] = [];
  const m = Number(mask) || 0;
  for (let d = 0; d < 7; d++) if (m & (1 << d)) out.push(d);
  return out;
}

/** The columns `task_recurrences` keeps a pattern in. */
export type RecurrenceRow = {
  frequency: string;
  interval: number;
  workdays_only?: boolean | null;
  weekdays?: number | null;
  monthly_mode?: string | null;
  month_day?: number | null;
  month_nth?: number | null;
  month_weekday?: number | null;
  start_date: string;
  end_mode: string;
  occurrence_count?: number | null;
  end_date?: string | null;
  duration_days: number;
  non_working: string;
};

export function patternFromRow(row: RecurrenceRow): RecurrencePattern {
  const frequency = (RECURRENCE_FREQUENCIES as readonly string[]).includes(row.frequency)
    ? (row.frequency as RecurrenceFrequency)
    : "weekly";
  const p: RecurrencePattern = {
    frequency,
    interval: Math.max(1, Number(row.interval) || 1),
    start: String(row.start_date).slice(0, 10),
    end:
      row.end_mode === "until" && row.end_date
        ? { kind: "until", date: String(row.end_date).slice(0, 10) }
        : { kind: "count", count: Math.max(1, Number(row.occurrence_count) || 1) },
    durationDays: Math.max(1, Number(row.duration_days) || 1),
    nonWorking: row.non_working === "skip" ? "skip" : "next",
  };
  if (frequency === "daily" && row.workdays_only) p.workdaysOnly = true;
  if (frequency === "weekly") p.weekdays = maskToWeekdays(row.weekdays);
  if (frequency === "monthly") {
    p.monthly =
      row.monthly_mode === "nth"
        ? {
            mode: "nth",
            nth: ([1, 2, 3, 4, 5, -1].includes(Number(row.month_nth)) ? Number(row.month_nth) : 1) as MonthNth,
            weekday: Math.min(6, Math.max(0, Number(row.month_weekday) || 0)),
          }
        : { mode: "day", day: Math.min(31, Math.max(1, Number(row.month_day) || 1)) };
  }
  return p;
}

export function rowFromPattern(p: RecurrencePattern): RecurrenceRow {
  return {
    frequency: p.frequency,
    interval: p.interval,
    workdays_only: p.frequency === "daily" ? Boolean(p.workdaysOnly) : null,
    weekdays: p.frequency === "weekly" ? weekdaysToMask(p.weekdays ?? []) : null,
    monthly_mode: p.frequency === "monthly" ? (p.monthly?.mode ?? "day") : null,
    month_day: p.frequency === "monthly" && p.monthly?.mode === "day" ? p.monthly.day : null,
    month_nth: p.frequency === "monthly" && p.monthly?.mode === "nth" ? p.monthly.nth : null,
    month_weekday: p.frequency === "monthly" && p.monthly?.mode === "nth" ? p.monthly.weekday : null,
    start_date: p.start,
    end_mode: p.end.kind,
    occurrence_count: p.end.kind === "count" ? p.end.count : null,
    end_date: p.end.kind === "until" ? p.end.date : null,
    duration_days: p.durationDays,
    non_working: p.nonWorking,
  };
}

/** Same pattern (ignoring how it is stored). */
export function samePattern(a: RecurrencePattern, b: RecurrencePattern): boolean {
  return JSON.stringify(rowFromPattern(a)) === JSON.stringify(rowFromPattern(b));
}

// ------------------------------------------------------------- meeting notes

const MEETING_WORDS =
  /\b(meeting|meetings|walk|walkthrough|walk-through|toolbox|briefing|brief|stand-?up|huddle|review|inspection|progress call|catch-?up|call|kick-?off|workshop|minutes|tailgate)\b/i;

/** "Site meeting", "Safety walk", "Toolbox talk": an occurrence that has minutes. */
export function looksLikeMeeting(title: string): boolean {
  return MEETING_WORDS.test(title) || /\btoolbox talk\b/i.test(title);
}

// ------------------------------------------------------------- Microsoft Project

/**
 * Microsoft Project's XML has no task-level recurrence pattern: a recurring
 * task is a summary with `<Recurring>1</Recurring>` whose subtasks are the
 * occurrences. Some tools add a `<RecurringData>` block using the calendar
 * exception encoding (Type 7 daily, 6 weekly, 4 monthly on day N, 5 monthly
 * on the Nth weekday; DaysOfWeek Sunday = 1 … Saturday = 64; MonthItem =
 * weekday + 2; MonthPosition 0–3 = 1st–4th, 4 = last). Read it when present.
 */
export type MspRecurringData = {
  type: number | null;
  period: number | null;
  daysOfWeek: number | null;
  monthDay: number | null;
  monthItem: number | null;
  monthPosition: number | null;
  occurrences: number | null;
  fromDate: string | null;
  toDate: string | null;
  durationDays?: number | null;
};

export function patternFromMspRecurringData(
  d: MspRecurringData,
  fallback: { start: string | null; durationDays: number; count: number }
): RecurrencePattern | null {
  const start = d.fromDate ?? fallback.start;
  if (!start || !isIsoDate(start)) return null;
  const interval = Math.min(MAX_INTERVAL, Math.max(1, Math.round(d.period ?? 1)));
  const durationDays = Math.min(MAX_DURATION_DAYS, Math.max(1, Math.round(d.durationDays ?? fallback.durationDays)));
  const count = d.occurrences != null && d.occurrences > 0 ? Math.round(d.occurrences) : null;
  const end: RecurrenceEnd =
    count != null
      ? { kind: "count", count: Math.min(MAX_OCCURRENCES, count) }
      : d.toDate && isIsoDate(d.toDate)
        ? { kind: "until", date: d.toDate }
        : { kind: "count", count: Math.min(MAX_OCCURRENCES, Math.max(1, fallback.count)) };
  const base = { interval, start, end, durationDays, nonWorking: "next" as const };
  let p: RecurrencePattern;
  switch (d.type) {
    case 7:
    case 1:
      p = { frequency: "daily", ...base };
      break;
    case 6: {
      const days = maskToWeekdays(d.daysOfWeek);
      p = { frequency: "weekly", ...base, weekdays: days.length ? days : [weekdayOf(start)] };
      break;
    }
    case 4:
      p = {
        frequency: "monthly",
        ...base,
        monthly: { mode: "day", day: Math.min(31, Math.max(1, Math.round(d.monthDay ?? parts(start).d))) },
      };
      break;
    case 5: {
      const weekday = d.monthItem != null && d.monthItem >= 2 && d.monthItem <= 8 ? d.monthItem - 2 : weekdayOf(start);
      const pos = d.monthPosition ?? 0;
      const nth: MonthNth = pos >= 4 ? -1 : ((Math.max(0, Math.round(pos)) + 1) as MonthNth);
      p = { frequency: "monthly", ...base, monthly: { mode: "nth", nth, weekday } };
      break;
    }
    default:
      return null;
  }
  return recurrenceProblem(p) ? null : p;
}

function modeOf<T>(values: T[], key: (v: T) => string = (v) => String(v)): T | null {
  const counts = new Map<string, { v: T; n: number }>();
  for (const v of values) {
    const k = key(v);
    const cur = counts.get(k);
    if (cur) cur.n += 1;
    else counts.set(k, { v, n: 1 });
  }
  let best: { v: T; n: number } | null = null;
  for (const c of counts.values()) if (!best || c.n > best.n) best = c;
  return best?.v ?? null;
}

function workingDaysSpan(start: string, finish: string, calendar: RecurrenceCalendar) {
  let n = 0;
  let cur = start;
  for (let guard = 0; cur <= finish && guard < 400; guard++) {
    if (isWorkingDay(cur, calendar)) n += 1;
    cur = addDaysIso(cur, 1);
  }
  return Math.max(1, n);
}

function monthIndex(iso: string) {
  const { y, m } = parts(iso);
  return y * 12 + (m - 1);
}

function positiveDiffs(values: number[]) {
  const out: number[] = [];
  for (let i = 1; i < values.length; i++) {
    const d = values[i]! - values[i - 1]!;
    if (d > 0) out.push(d);
  }
  return out;
}

/**
 * The pattern that best explains a series' occurrence dates (a Microsoft
 * Project recurring task carries only its occurrences). Tries daily, weekly
 * and monthly patterns with both holiday rules and keeps the one whose dates
 * match most; null when nothing explains at least 80% of them. The file's
 * dates are kept either way: this only sets what a later edit starts from.
 */
export function inferRecurrencePattern(
  occurrences: { start: string; finish?: string | null }[],
  calendar: RecurrenceCalendar
): RecurrencePattern | null {
  const starts = [...new Set(occurrences.map((o) => o.start.slice(0, 10)).filter(isIsoDate))].sort();
  const n = starts.length;
  if (!n || n > MAX_OCCURRENCES) return null;
  const durationDays = Math.min(
    MAX_DURATION_DAYS,
    modeOf(
      occurrences
        .filter((o) => isIsoDate(o.start.slice(0, 10)))
        .map((o) => workingDaysSpan(o.start.slice(0, 10), (o.finish ?? o.start).slice(0, 10), calendar))
    ) ?? 1
  );
  const first = starts[0]!;
  const end: RecurrenceEnd = { kind: "count", count: n };

  // A first occurrence moved off a holiday started on the day it was moved from.
  const firsts = [first];
  for (let back = 1; back <= 7; back++) {
    const d = addDaysIso(first, -back);
    if (isWorkingDay(d, calendar)) break;
    firsts.push(d);
  }

  const shapes: Omit<RecurrencePattern, "start" | "end" | "durationDays" | "nonWorking">[] = [];
  const pushShape = (s: (typeof shapes)[number]) => {
    if (!shapes.some((x) => JSON.stringify(x) === JSON.stringify(s))) shapes.push(s);
  };
  const dayNums = starts.map((s) => Date.parse(`${s}T12:00:00Z`) / 86_400_000);
  const dayGaps = positiveDiffs(dayNums);
  if (n === 1) {
    pushShape({ frequency: "weekly", interval: 1, weekdays: [weekdayOf(first)] });
  } else {
    // Simplest first: on equal scores the earlier shape wins, so a weekly
    // Monday series reads "every week on Mon", not "every 7 days".
    pushShape({ frequency: "daily", interval: 1, workdaysOnly: true });
    pushShape({ frequency: "daily", interval: 1 });
    // Weekly: the weekdays used, every K weeks.
    const weeks = [...new Set(starts.map((s) => Date.parse(`${mondayOf(s)}T12:00:00Z`) / 86_400_000 / 7))].sort(
      (a, b) => a - b
    );
    const weekGaps = positiveDiffs(weeks);
    const byDay = new Map<number, number>();
    for (const s of starts) byDay.set(weekdayOf(s), (byDay.get(weekdayOf(s)) ?? 0) + 1);
    const all = [...byDay.keys()].sort((a, b) => a - b);
    const common = all.filter((d) => (byDay.get(d) ?? 0) >= 2);
    const sets = [all];
    if (common.length && common.length < all.length) sets.unshift(common);
    // Every 4+ weeks on one day reads better as monthly when that fits too
    // (two Mondays 4 weeks apart: "the 1st Monday"), so those go after it.
    const longWeekly: (typeof shapes)[number][] = [];
    for (const k of new Set([modeOf(weekGaps) ?? 1, weekGaps.length ? Math.min(...weekGaps) : 1])) {
      for (const days of sets) {
        if (k < 1 || k > MAX_INTERVAL) continue;
        const shape = { frequency: "weekly" as const, interval: k, weekdays: days };
        if (k >= 4) longWeekly.push(shape);
        else pushShape(shape);
      }
    }
    // Monthly: on day N, or on the Nth (or last) weekday.
    const months = [...new Set(starts.map(monthIndex))].sort((a, b) => a - b);
    const monthGaps = positiveDiffs(months);
    const ks = new Set([modeOf(monthGaps) ?? 1, monthGaps.length ? Math.min(...monthGaps) : 1]);
    const dom = modeOf(starts.map((s) => parts(s).d)) ?? parts(first).d;
    const lastDay = starts.filter((s) => {
      const { y, m, d } = parts(s);
      return d === daysInMonth(y, m);
    }).length;
    const nthOf = (s: string) => {
      const { d } = parts(s);
      return `${Math.ceil(d / 7)}:${weekdayOf(s)}`;
    };
    const lastOf = (s: string) => {
      const { y, m, d } = parts(s);
      return d + 7 > daysInMonth(y, m) ? `-1:${weekdayOf(s)}` : "none";
    };
    const nth = modeOf(starts.map(nthOf));
    const last = modeOf(starts.map(lastOf).filter((x) => x !== "none"));
    for (const k of ks) {
      if (k < 1 || k > MAX_INTERVAL) continue;
      pushShape({ frequency: "monthly", interval: k, monthly: { mode: "day", day: dom } });
      if (lastDay * 2 >= n) pushShape({ frequency: "monthly", interval: k, monthly: { mode: "day", day: 31 } });
      for (const key of [nth, last]) {
        if (!key) continue;
        const [a, b] = key.split(":").map(Number);
        if (a == null || b == null || !Number.isFinite(a) || !Number.isFinite(b)) continue;
        if (![1, 2, 3, 4, 5, -1].includes(a)) continue;
        pushShape({ frequency: "monthly", interval: k, monthly: { mode: "nth", nth: a as MonthNth, weekday: b } });
      }
    }
    longWeekly.forEach(pushShape);
    // Daily every K days last.
    for (const k of new Set([modeOf(dayGaps) ?? 1, Math.min(...dayGaps)])) {
      if (k > 1 && k <= MAX_INTERVAL) pushShape({ frequency: "daily", interval: k });
    }
  }

  const want = new Set(starts);
  let best: { p: RecurrencePattern; score: number; hits: number } | null = null;
  for (const shape of shapes) {
    for (const start of firsts) {
      for (const nonWorking of NON_WORKING_RULES) {
        const p: RecurrencePattern = { ...shape, start, end, durationDays, nonWorking };
        if (recurrenceProblem(p)) continue;
        const got = generateOccurrences(p, calendar).occurrences.map((o) => o.start);
        const hits = got.filter((d) => want.has(d)).length;
        const score = hits * 2 - (got.length - hits) - (n - hits);
        if (!best || score > best.score) best = { p, score, hits };
      }
    }
  }
  if (!best || best.hits < Math.ceil(n * 0.8)) return null;
  return best.p;
}
