/**
 * Automatic scheduling per task (1.23): where each automatic task's dates go,
 * given its links, duration, constraint, calendar and progress, and why.
 *
 * Pure (no I/O, no stores), so the same input always gives the same result.
 * `rescheduleProject` (modules/schedule/auto-reschedule.ts) feeds it a
 * project's tasks after every edit that changes an input and writes the
 * moves through the audited date change, each with the reason built here.
 *
 * ## What moves and what stays
 *
 * - Only automatic tasks (`schedule_mode = "auto"`) move, earlier as well as
 *   later. Every other task is a fixed point whose dates feed its successors:
 *   - manual tasks (null mode: every task from before 1.23);
 *   - locked dates (`date_locked`);
 *   - finished tasks (done, 100 % or an actual finish);
 *   - cancelled and N/A tasks, which also stop driving their successors
 *     (as `waitingOn` treats them);
 *   - tasks in a loop of links (reported, never looped).
 * - A task under way keeps its start (its actual start when one is set)
 *   and its working days. Its remaining work moves to the status date only
 *   when asked (`resumeRemaining`: Update Project's "reschedule unfinished
 *   work"), as in Microsoft Project and P6, where that is a step the
 *   scheduler takes, not something every edit does (1.51). Then a task
 *   that is behind finishes later, never earlier than planned.
 * - Summary tasks are not moved: their bars roll up on the Gantt. Links on a
 *   summary bind its leaf tasks, as in levelling and Microsoft Project; a
 *   summary as predecessor counts from its first leaf start (SS / SF) or its
 *   last leaf finish (FS / FF).
 *
 * ## Days
 *
 * - Durations are working days on each task's own calendar (the task's,
 *   else the project's; null = the built-in working days). A task keeps the
 *   working days it has (start to finish), so moving it never stretches it.
 * - Links are FS / SS / FF / SF with lag in working days on the successor's
 *   calendar: the same formulas as `computeCpm` (exclusive finish), placed
 *   on each task's own working-day axis (`workingDayAxis`) so a task on a
 *   six-day calendar works Saturdays and one on five days does not.
 * - Constraint dates use cpm.ts's rule: a start constraint counts from the
 *   start of its date, a finish constraint from the end of it. Constraints
 *   are honoured over links, as Project does by default: "must start on"
 *   and "start/finish no later than" can hold a task before its links allow;
 *   `linkWarnings` then reports the broken link.
 * - Nothing driving an automatic task (no link, no constraint) puts it on
 *   the project start, as in Project.
 * - As Late As Possible: after the forward pass, latest first, an ALAP task
 *   moves as late as its successors' scheduled dates (or the project finish,
 *   or its deadline) allow, never earlier than its early dates.
 * - A levelling delay (`leveling_delay`, working days) is added after links
 *   and constraints. A part-day task's may hold part of a day (levelling by
 *   the hour, 1.42); a whole-day task's counts in whole days.
 * - A milestone takes no days. It sits at the start of its date when a start
 *   (or the project start) places it, and at the end of it when a finish
 *   places it (an FS link from a task finishing that day). A milestone that
 *   is not automatic is read as the end of its day.
 *
 * ## Part days (1.25)
 *
 * - A task with times (`start_time`, `end_time`) sits at fractional
 *   working-day offsets (lib/schedule/part-day.ts) and keeps its working
 *   minutes when it moves, so a 4 h job stays 4 h. Lags given in hours
 *   (`CpmLink.hours`) are exact; other lags stay whole days.
 * - A task without times whose links put it mid-day (after a part-day
 *   predecessor or an hour lag) gets times, as in Project. Projects with no
 *   times and no hour lags never take that path, so their answers are the
 *   whole-day answers they always were.
 * - The status date may carry a time ("2027-03-01T13:00"): work left on a
 *   task under way resumes from that moment.
 */
import { cpmDurationDays, type CpmLink } from "@/lib/schedule/cpm";
import { elapsedLagText, expandElapsedAuto, isElapsedStep, type ElapsedStepInfo } from "@/lib/schedule/elapsed";
import {
  clockMinutesBetween,
  finishAfter,
  hoursWords,
  momentOf,
  normalizeTime,
  placeOffsets,
  spanWorkDays,
  spanWorkMinutes,
  splitMoment,
  startBefore,
  toWorkOffset,
  workClock,
  type WorkClock,
} from "@/lib/schedule/part-day";
import {
  countWorkingDays,
  shiftIsoDay,
  startsWithRealDay,
  workingDayAxis,
  workingDaysBetween,
  type WorkCalendar,
  type WorkingDayAxis,
} from "@/lib/working-days";

export type ScheduleMode = "manual" | "auto";
type LinkType = "FS" | "SS" | "FF" | "SF";

/**
 * The mode a task schedules in. Null (every task from before 1.23) is
 * manual for a task; a summary with no mode set rolls up, as summaries
 * always have, so it reads as automatic.
 */
export function effectiveScheduleMode(
  task: { schedule_mode?: string | null },
  isSummary = false
): ScheduleMode {
  if (task.schedule_mode === "auto") return "auto";
  if (task.schedule_mode === "manual") return "manual";
  return isSummary ? "auto" : "manual";
}

export function isAutoScheduled(task: { schedule_mode?: string | null }, isSummary = false) {
  return effectiveScheduleMode(task, isSummary) === "auto";
}

/** Plain words for the drawer field and the Mode column. */
export const SCHEDULE_MODE_LABEL: Record<ScheduleMode, string> = {
  manual: "Manual",
  auto: "Automatic",
};

export const SCHEDULE_MODE_HINT: Record<ScheduleMode, string> = {
  manual: "Dates stay where you put them",
  auto: "Dates follow links and calendar",
};

export type AutoTask = {
  id: string;
  title: string;
  parent_id?: string | null;
  /** Stored dates (YYYY-MM-DD); the finish is the last working day. */
  start: string | null;
  finish: string | null;
  schedule_mode?: string | null;
  /** The task's working calendar (its own, else the project's); null = built-in. */
  calendar?: WorkCalendar | null;
  /** Predecessor links (`cpmLinks`). */
  links?: CpmLink[];
  constraint_type?: string | null;
  constraint_date?: string | null;
  deadline?: string | null;
  milestone?: boolean | null;
  status?: string | null;
  progress?: number | null;
  actual_start?: string | null;
  actual_finish?: string | null;
  date_locked?: boolean | null;
  leveling_delay?: number | null;
  /** Part-day dates (1.25): "HH:MM" on the start and finish; null = whole days. */
  start_time?: string | null;
  end_time?: string | null;
  actual_start_time?: string | null;
  /** Hours per day on the task's calendar (8 when unset): its standard day. */
  hoursPerDay?: number | null;
};

export type AutoScheduleInput = {
  tasks: readonly AutoTask[];
  /** Where an automatic task with nothing driving it starts. */
  projectStart?: string | null;
  /** The project calendar: the finish change is counted on it. */
  projectCalendar?: WorkCalendar | null;
  /**
   * Today: a task under way schedules its remaining work from here. May
   * carry a time ("2027-03-01T13:00", part-day scheduling).
   */
  statusDate?: string | null;
  /**
   * Move the remaining work of tasks under way to the status date (1.51).
   * Only Update Project's "reschedule unfinished work" asks for this;
   * every other pass leaves work left where it is, as Project and P6 do.
   */
  resumeRemaining?: boolean | null;
  /** Schedule these tasks as automatic (the Switch to automatic preview). */
  asAuto?: ReadonlySet<string> | null;
  /**
   * Working days to use instead of the stored span (a calendar change keeps
   * the task's duration, as in Project).
   */
  durations?: Readonly<Record<string, number>> | null;
  /**
   * Working minutes to use instead of the stored span for part-day tasks
   * (1.25), when their calendar changed.
   */
  workMinutes?: Readonly<Record<string, number>> | null;
  /**
   * Hold automatic tasks at these starts (what-if Apply, levelling Apply).
   * The result says what keeps each there: a Start No Earlier Than date
   * (`as: "snet"`, which replaces the constraint and clears any levelling
   * delay) or a levelling delay (`as: "delay"`). A start may carry a time
   * ("2027-03-01T13:00"): a part-day task's delay is then exact (1.42).
   */
  holds?: { starts: Readonly<Record<string, string>>; as: "snet" | "delay" } | null;
};

export type AutoDriver =
  | {
      kind: "link";
      taskId: string;
      title: string;
      type: LinkType;
      lag: number;
      /** A lag given in hours (1.25). */
      lagHours?: number;
      /** An elapsed lag (1.36), in clock hours (− = lead). */
      elapsedHours?: number;
      /** The predecessor's date that binds (its start or finish), with a time when it has one. */
      date: string;
      /** The predecessor moved in this run ("now finishes"). */
      moved: boolean;
      /** The predecessor is a milestone ("is on"). */
      milestone: boolean;
    }
  | { kind: "constraint"; type: string; date: string }
  | { kind: "project_start"; date: string }
  | { kind: "actual_start"; date: string }
  | { kind: "remaining"; date: string; days: number }
  | { kind: "alap"; taskId: string | null; title: string | null; date: string }
  | { kind: "deadline"; date: string }
  | { kind: "duration"; days: number }
  | { kind: "hold"; date: string };

/** Times go with the dates only when set (part-day dates, 1.25). */
export type AutoTimes = { start_time?: string; end_time?: string };

export type AutoMove = {
  taskId: string;
  title: string;
  from: { start: string | null; finish: string | null } & AutoTimes;
  to: { start: string; finish: string } & AutoTimes;
  /** Working days the start moved on the task's calendar (+ later, − earlier); fractional for part days. */
  startDays: number;
  finishDays: number;
  /** Working hours the start and finish moved, when part of a day is involved. */
  startHours?: number;
  finishHours?: number;
  driver: AutoDriver;
  /** Levelling delay in the new start (working days). */
  delay: number;
  /** Plain words: "Moved 2 working days later: 'Pour slab L2' now finishes Thu 10 Dec 2026". */
  reason: string;
};

export type AutoLoop = { ids: string[]; titles: string[] };

export type AutoHold = {
  /** Start No Earlier Than this date (holds as "snet"). */
  constraint_date?: string;
  /** Levelling delay in working days (holds as "delay"). */
  leveling_delay?: number;
};

export type AutoScheduleResult = {
  /** Where every dated leaf task sits after scheduling (fixed ones where they are). */
  dates: Record<string, { start: string; finish: string } & AutoTimes>;
  moves: AutoMove[];
  loops: AutoLoop[];
  /** Automatic tasks left where they are, and why. */
  skipped: { taskId: string; title: string; why: string }[];
  /** What keeps each held task at its start (see `holds`). */
  holds: Record<string, AutoHold>;
  /** The project finish (latest leaf finish) before and after. */
  finish: { before: string | null; after: string | null; days: number };
};

// ------------------------------------------------------------------ helpers

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function validIso(v: string | null | undefined): v is string {
  if (typeof v !== "string") return false;
  // A real day needs no Date to tell (1.48.0); anything else as before.
  if (startsWithRealDay(v)) return true;
  return /^\d{4}-\d{2}-\d{2}/.test(v) && Number.isFinite(Date.parse(`${v.slice(0, 10)}T00:00:00Z`));
}

function iso(v: string): string {
  return v.slice(0, 10);
}

function nextDay(d: string, step = 1): string {
  return shiftIsoDay(d, step);
}

/**
 * "Thu 10 Dec 2026" (no locale or time zone involved); a moment with a
 * time ("2026-12-10T13:00") reads "Thu 10 Dec 2026 13:00".
 */
export function autoDayLabel(d: string): string {
  const [y, m, day] = d.slice(0, 10).split("-").map(Number);
  const wd = new Date(`${d.slice(0, 10)}T12:00:00Z`).getUTCDay();
  const time = d.length > 10 ? normalizeTime(d.slice(11, 16)) : null;
  return `${WEEKDAYS[wd]} ${day} ${MONTHS[(m ?? 1) - 1]} ${y}${time ? ` ${time}` : ""}`;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const quote = (s: string) => `'${s}'`;

function linkTypeOf(raw: string | null | undefined): LinkType {
  const t = (raw ?? "FS").toUpperCase();
  return t === "SS" || t === "FF" || t === "SF" ? t : "FS";
}

/** A link's lag: whole days, or exact for a lag given in hours (`CpmLink.hours`). */
function lagOf(l: CpmLink): number {
  const raw = l.lag;
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 0;
  if (typeof l.hours === "number" && Number.isFinite(l.hours)) return Math.round(raw * 1e9) / 1e9;
  return Math.trunc(raw);
}

function finished(t: AutoTask) {
  return t.status === "done" || (t.progress ?? 0) >= 100 || validIso(t.actual_finish);
}

function inactive(t: AutoTask) {
  return t.status === "cancelled" || t.status === "na";
}

function underWay(t: AutoTask) {
  return t.status === "in_progress" || (t.progress ?? 0) > 0 || validIso(t.actual_start);
}

const FINISH_CONSTRAINTS = new Set(["FNET", "FNLT", "MFO"]);

const CONSTRAINT_WORDS: Record<string, string> = {
  SNET: "start no earlier than",
  SNLT: "start no later than",
  MSO: "must start on",
  FNET: "finish no earlier than",
  FNLT: "finish no later than",
  MFO: "must finish on",
};

/** "+2 days lag" / "3 days lead" / "+4 hours lag" after a link, or "". */
function lagWords(lag: number, hours?: number | null, elapsedHours?: number | null) {
  if (typeof elapsedHours === "number" && elapsedHours) {
    const text = elapsedLagText(elapsedHours / 24, elapsedHours);
    return elapsedHours > 0 ? ` (${text} lag)` : ` (${text.slice(1)} lead)`;
  }
  if (typeof hours === "number" && hours) {
    return hours > 0 ? ` (+${hoursWords(hours)} lag)` : ` (${hoursWords(-hours)} lead)`;
  }
  if (!lag) return "";
  return lag > 0 ? ` (+${plural(lag, "day")} lag)` : ` (${plural(-lag, "day")} lead)`;
}

/** "2 working days", "1.5 working days" or, under a day, "4 hours". */
function workSpan(days: number, hours: number | null | undefined) {
  const n = Math.abs(days);
  if (Math.abs(n - Math.round(n)) <= 1e-6) return plural(Math.round(n), "working day");
  if (n < 1 && hours != null) return hoursWords(Math.abs(hours));
  return `${Math.round(n * 100) / 100} working days`;
}

function driverWords(d: AutoDriver): string {
  switch (d.kind) {
    case "link": {
      const now = d.moved ? "now " : "";
      if (d.milestone) return `${quote(d.title)} is ${now}on ${autoDayLabel(d.date)}${lagWords(d.lag, d.lagHours, d.elapsedHours)}`;
      const verb = d.type === "FS" || d.type === "FF" ? "finishes" : "starts";
      return `${quote(d.title)} ${now}${verb} ${autoDayLabel(d.date)}${lagWords(d.lag, d.lagHours, d.elapsedHours)}`;
    }
    case "constraint": {
      const w = CONSTRAINT_WORDS[d.type] ?? "constraint";
      return `${w[0]!.toUpperCase()}${w.slice(1)} ${autoDayLabel(d.date)}`;
    }
    case "project_start":
      return `nothing comes before it, so it starts with the project on ${autoDayLabel(d.date)}`;
    case "actual_start":
      return `it started on ${autoDayLabel(d.date)} (actual start)`;
    case "remaining":
      return Number.isInteger(d.days)
        ? `${plural(d.days, "working day")} of work left from the status date, ${autoDayLabel(d.date)}`
        : `${Math.round(d.days * 100) / 100} working days of work left from the status date, ${autoDayLabel(d.date)}`;
    case "alap":
      return d.title
        ? `as late as possible: ${quote(d.title)} starts ${autoDayLabel(d.date)}`
        : `as late as possible before the project finish, ${autoDayLabel(d.date)}`;
    case "deadline":
      return `as late as possible, by its deadline ${autoDayLabel(d.date)}`;
    case "duration":
      return Number.isInteger(d.days)
        ? `it takes ${plural(d.days, "working day")} on its calendar`
        : `it takes ${Math.round(d.days * 100) / 100} working days on its calendar`;
    case "hold":
      return `held at ${autoDayLabel(d.date)}`;
  }
}

function moveReason(m: Omit<AutoMove, "reason">): string {
  const dir = (n: number, hours?: number) => `${workSpan(n, hours)} ${n > 0 ? "later" : "earlier"}`;
  const delay = m.delay > 0 ? `; levelling delay ${plural(m.delay, "working day")}` : "";
  const why = `${driverWords(m.driver)}${delay}`;
  if (m.startDays !== 0) return `Moved ${dir(m.startDays, m.startHours)}: ${why}`;
  if (m.finishDays !== 0) return `Finish moved ${dir(m.finishDays, m.finishHours)}: ${why}`;
  // Same working days, different dates (a stored date on a day off).
  return `Moved to working days: ${why}`;
}

// ------------------------------------------------------------------ engine

type Pos = {
  start: string;
  finish: string;
  /** Part-day times (null = the day's start / end). */
  startTime: string | null;
  finishTime: string | null;
  /**
   * Boundaries as moments: a task's start, the day after its finish (or the
   * finish moment of a part-day task).
   */
  sBound: string;
  fBound: string;
};

type Node = {
  t: AutoTask;
  index: number;
  cal: WorkCalendar | null;
  axis: WorkingDayAxis;
  clock: WorkClock;
  /** Working days (0 for a milestone); fractional for a part-day task. */
  d: number;
  /** A part-day task (it has times): it keeps `minutes` working minutes when it moves. */
  timed: boolean;
  minutes: number;
  milestone: boolean;
  auto: boolean;
  fixed: "manual" | "locked" | "finished" | "inactive" | "loop" | null;
  started: boolean;
  refs: {
    preds: Node[];
    type: LinkType;
    lag: number;
    lagHours: number | null;
    ownerId: string;
    ownerTitle: string;
    summary: boolean;
  }[];
  succs: Node[];
  pos: Pos | null;
  driver: AutoDriver | null;
  delay: number;
  /** Start offset (own axis) before ALAP and delay, for holds. */
};

function stored(n: Node): Pos {
  const start = iso(n.t.start!);
  const finish = validIso(n.t.finish) && n.t.finish! >= start ? iso(n.t.finish!) : start;
  const st = normalizeTime(n.t.start_time);
  const ft = validIso(n.t.finish) ? normalizeTime(n.t.end_time) : null;
  if (n.milestone) {
    // A fixed milestone sits at the end of its day, or at its time.
    const time = ft ?? st;
    if (time) {
      const b = momentOf(finish, time);
      return { start: finish, finish, startTime: time, finishTime: time, sBound: b, fBound: b };
    }
    const b = nextDay(finish);
    return { start: finish, finish, startTime: null, finishTime: null, sBound: b, fBound: b };
  }
  return {
    start,
    finish,
    startTime: st,
    finishTime: ft,
    sBound: momentOf(start, st),
    fBound: ft ? momentOf(finish, ft) : nextDay(finish),
  };
}

const isWhole = (x: number) => Math.abs(x - Math.round(x)) < 1e-9;

/** A levelling delay kept to a millionth of a working day (well under a minute). */
const roundDelay = (x: number) => Math.round(x * 1e6) / 1e6;

/** A moment (a date, or a date and time) as an offset on n's clock. */
function at(n: Node, moment: string): number {
  if (moment.length <= 10) return n.axis.index(moment);
  const m = splitMoment(moment);
  return m.time ? toWorkOffset(m.date, m.time, n.clock) : n.axis.index(m.date);
}

/** Where n finishes when it starts at offset s. */
function finishFor(n: Node, s: number): number {
  return n.timed ? finishAfter(n.clock, s, n.minutes) : s + n.d;
}

/** Where n starts when it finishes at offset f. */
function startFor(n: Node, f: number): number {
  return n.timed ? startBefore(n.clock, f, n.minutes) : f - n.d;
}

function timedPos(n: Node, s: number, f: number): Pos {
  const p = placeOffsets(n.clock, s, f);
  return {
    start: p.start,
    finish: p.finish,
    startTime: p.start_time,
    finishTime: p.end_time,
    sBound: momentOf(p.start, p.start_time),
    fBound: p.end_time ? momentOf(p.finish, p.end_time) : nextDay(p.finish),
  };
}

function placeAt(n: Node, s: number, finishSide: boolean): Pos {
  if (n.milestone) {
    if (!isWhole(s)) {
      const p = placeOffsets(n.clock, s, s);
      const time = finishSide ? (p.end_time ?? p.start_time) : p.start_time;
      const b = momentOf(p.start, time);
      return { start: p.start, finish: p.start, startTime: time, finishTime: time, sBound: b, fBound: b };
    }
    const k = Math.round(s);
    if (finishSide) {
      const day = n.axis.at(k - 1);
      const b = nextDay(day);
      return { start: day, finish: day, startTime: null, finishTime: null, sBound: b, fBound: b };
    }
    const day = n.axis.at(k);
    return { start: day, finish: day, startTime: null, finishTime: null, sBound: day, fBound: day };
  }
  if (!n.timed && isWhole(s) && isWhole(n.d)) {
    const k = Math.round(s);
    const start = n.axis.at(k);
    const finish = n.axis.at(k + Math.round(n.d) - 1);
    return { start, finish, startTime: null, finishTime: null, sBound: start, fBound: nextDay(finish) };
  }
  return timedPos(n, s, finishFor(n, s));
}

const samePos = (a: Pos, b: Pos) =>
  a.start === b.start && a.finish === b.finish && a.startTime === b.startTime && a.finishTime === b.finishTime;

const timesOf = (p: { startTime: string | null; finishTime: string | null }): AutoTimes => ({
  ...(p.startTime ? { start_time: p.startTime } : {}),
  ...(p.finishTime ? { end_time: p.finishTime } : {}),
});

type Run = {
  list: Node[];
  loops: AutoLoop[];
  skipped: AutoScheduleResult["skipped"];
  holds: Record<string, AutoHold>;
  /** Hidden elapsed-lag steps (1.36), by id; their nodes are already out of `list`. */
  steps: Map<string, ElapsedStepInfo>;
  /** The nodes of those steps, for link warnings. */
  stepNodes: Map<string, Node>;
};

/**
 * Where every automatic task goes. Moves come back sorted by new start,
 * then title, then id.
 */
export function autoSchedule(input: AutoScheduleInput): AutoScheduleResult {
  const { list, loops, skipped, holds } = run(input);
  const dates: AutoScheduleResult["dates"] = {};
  const moves: AutoMove[] = [];
  for (const n of list) {
    if (!n.pos) continue;
    dates[n.t.id] = { start: n.pos.start, finish: n.pos.finish, ...timesOf(n.pos) };
    if (n.fixed) continue;
    const was = stored(n);
    if (samePos(n.pos, was)) continue;
    const partDay = Boolean(was.startTime || was.finishTime || n.pos.startTime || n.pos.finishTime);
    let startDays = workingDaysBetween(was.start, n.pos.start, n.cal);
    let finishDays = workingDaysBetween(was.finish, n.pos.finish, n.cal);
    let hours: { startHours?: number; finishHours?: number } = {};
    if (partDay) {
      startDays = round6(at(n, n.pos.sBound) - at(n, was.sBound));
      finishDays = round6(at(n, n.pos.fBound) - at(n, was.fBound));
      const mins = (a: string, b: string) => {
        const lo = a <= b ? a : b;
        const hi = a <= b ? b : a;
        const m = clockMinutes(n, lo, hi);
        return (a <= b ? m : -m) / 60;
      };
      hours = { startHours: mins(was.sBound, n.pos.sBound), finishHours: mins(was.fBound, n.pos.fBound) };
    }
    const base = {
      taskId: n.t.id,
      title: n.t.title,
      from: {
        start: validIso(n.t.start) ? iso(n.t.start!) : null,
        finish: validIso(n.t.finish) ? iso(n.t.finish!) : null,
        ...timesOf({ startTime: was.startTime, finishTime: n.milestone ? null : was.finishTime }),
      },
      to: { start: n.pos.start, finish: n.pos.finish, ...timesOf(n.pos) },
      startDays,
      finishDays,
      ...hours,
      // Same start, new finish: only the working days explain it.
      driver:
        !n.started && n.pos.sBound === was.sBound
          ? { kind: "duration" as const, days: round6(n.d) }
          : (n.driver ?? { kind: "duration" as const, days: round6(n.d) }),
      delay: n.pos.sBound === was.sBound ? 0 : n.delay,
    };
    moves.push({ ...base, reason: moveReason(base) });
  }
  moves.sort(
    (a, b) =>
      a.to.start.localeCompare(b.to.start) || a.title.localeCompare(b.title) || a.taskId.localeCompare(b.taskId)
  );
  const live = list.filter((n) => !inactive(n.t));
  const before = live.map((n) => stored(n).finish).sort().at(-1) ?? null;
  const after = live.map((n) => n.pos?.finish ?? stored(n).finish).sort().at(-1) ?? null;
  const days =
    before && after ? workingDaysBetween(before, after, input.projectCalendar ?? null) : 0;
  return { dates, moves, loops, skipped, holds, finish: { before, after, days } };
}

const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

/** Working minutes between two moments on n's calendar. */
function clockMinutes(n: Node, from: string, to: string): number {
  return Math.round(clockMinutesBetween(n.clock, from, to));
}

function run(raw: AutoScheduleInput): Run {
  // Elapsed lags (1.36): each becomes a hidden step on the Elapsed calendar.
  const expanded = expandElapsedAuto(raw.tasks);
  const input: AutoScheduleInput = expanded.steps.size ? { ...raw, tasks: expanded.tasks } : raw;
  const asAuto = input.asAuto ?? null;
  const byId = new Map(input.tasks.map((t) => [t.id, t]));
  const children = new Map<string, AutoTask[]>();
  for (const t of input.tasks) {
    if (t.parent_id && byId.has(t.parent_id) && t.parent_id !== t.id) {
      const list = children.get(t.parent_id) ?? [];
      list.push(t);
      children.set(t.parent_id, list);
    }
  }
  const isSummary = (id: string) => (children.get(id)?.length ?? 0) > 0;

  // One working-day axis per calendar, all from the same origin.
  const origin =
    (validIso(input.projectStart) ? iso(input.projectStart!) : null) ??
    input.tasks
      .map((t) => (validIso(t.start) ? iso(t.start!) : null))
      .filter((d): d is string => Boolean(d))
      .sort()[0] ??
    (validIso(input.statusDate) ? iso(input.statusDate!) : "2000-01-03");
  const axes = new Map<WorkCalendar | null, WorkingDayAxis>();
  const axisOf = (cal: WorkCalendar | null) => {
    let a = axes.get(cal);
    if (!a) axes.set(cal, (a = workingDayAxis(origin, cal)));
    return a;
  };
  const clocks = new Map<WorkCalendar | null, Map<number, WorkClock>>();
  const clockOf = (cal: WorkCalendar | null, hpd: number | null | undefined) => {
    const h = typeof hpd === "number" && hpd > 0 ? hpd : 0;
    let byH = clocks.get(cal);
    if (!byH) clocks.set(cal, (byH = new Map()));
    let c = byH.get(h);
    if (!c) byH.set(h, (c = workClock(origin, cal, h || null, axisOf(cal))));
    return c;
  };

  const skipped: AutoScheduleResult["skipped"] = [];
  const nodes = new Map<string, Node>();
  const list: Node[] = [];
  input.tasks.forEach((t, index) => {
    if (isSummary(t.id)) return;
    const auto = t.schedule_mode === "auto" || Boolean(asAuto?.has(t.id));
    if (!validIso(t.start)) {
      if (auto && !inactive(t)) skipped.push({ taskId: t.id, title: t.title, why: "has no start date" });
      return;
    }
    const cal = t.calendar ?? null;
    const start = iso(t.start!);
    const finish = validIso(t.finish) && iso(t.finish!) >= start ? iso(t.finish!) : start;
    const milestone = Boolean(t.milestone) && start === finish;
    const override = input.durations?.[t.id];
    const clock = clockOf(cal, t.hoursPerDay);
    const timed = !milestone && Boolean(normalizeTime(t.start_time) || normalizeTime(t.end_time));
    const span = { start, finish, start_time: t.start_time, end_time: t.end_time };
    const d = milestone
      ? 0
      : timed
        ? Math.max(1e-6, spanWorkDays(span, clock))
        : override != null && Number.isFinite(override) && override >= 1
          ? Math.round(override)
          : cal
            ? cpmDurationDays(start, finish, cal)
            : Math.max(1, countWorkingDays(start, finish, null));
    const n: Node = {
      t,
      index,
      cal,
      axis: axisOf(cal),
      clock,
      d,
      timed,
      minutes: timed
        ? input.workMinutes?.[t.id] != null && input.workMinutes[t.id]! > 0
          ? input.workMinutes[t.id]!
          : spanWorkMinutes(span, clock)
        : 0,
      milestone,
      auto,
      fixed: !auto
        ? "manual"
        : t.date_locked
          ? "locked"
          : inactive(t)
            ? "inactive"
            : finished(t)
              ? "finished"
              : null,
      started: false,
      refs: [],
      succs: [],
      pos: null,
      driver: null,
      delay: 0,
    };
    n.started = !n.fixed && underWay(t);
    nodes.set(t.id, n);
    list.push(n);
  });

  // Leaf descendants of a task (itself when it is a scheduled leaf).
  const leafMemo = new Map<string, Node[]>();
  const leavesOf = (id: string, seen = new Set<string>()): Node[] => {
    const hit = leafMemo.get(id);
    if (hit) return hit;
    if (seen.has(id)) return [];
    seen.add(id);
    const own = nodes.get(id);
    const out = own ? [own] : (children.get(id) ?? []).flatMap((c) => leavesOf(c.id, seen));
    leafMemo.set(id, out);
    return out;
  };
  const ancestors = (t: AutoTask) => {
    const out: AutoTask[] = [];
    const seen = new Set<string>([t.id]);
    let p = t.parent_id ? byId.get(t.parent_id) : undefined;
    while (p && !seen.has(p.id)) {
      out.push(p);
      seen.add(p.id);
      p = p.parent_id ? byId.get(p.parent_id) : undefined;
    }
    return out;
  };

  // Links: the task's own, then its summaries' (a summary's link binds its leaves).
  for (const n of list) {
    const seen = new Set<string>();
    for (const owner of [n.t, ...ancestors(n.t)]) {
      for (const l of owner.links ?? []) {
        if (!l?.id || !byId.has(l.id)) continue;
        const pred = byId.get(l.id)!;
        if (inactive(pred)) continue;
        const type = linkTypeOf(l.type);
        const lag = lagOf(l);
        const lagHours = typeof l.hours === "number" && Number.isFinite(l.hours) ? l.hours : null;
        const key = `${l.id}|${type}|${lag}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const preds = leavesOf(l.id).filter((p) => p !== n && !inactive(p.t));
        if (!preds.length) continue;
        n.refs.push({
          preds,
          type,
          lag,
          lagHours,
          ownerId: pred.id,
          ownerTitle: pred.title || "Untitled task",
          summary: isSummary(pred.id),
        });
        for (const p of preds) if (!p.succs.includes(n)) p.succs.push(n);
      }
    }
  }
  for (const n of list) n.succs.sort((a, b) => a.index - b.index);

  // Order: predecessors first (Kahn, input order). Loops are reported and
  // their tasks stay where they are; what follows them is still scheduled.
  const loops: AutoLoop[] = [];
  const order: Node[] = [];
  {
    const indeg = new Map<Node, number>();
    for (const n of list) indeg.set(n, 0);
    const predSet = new Map<Node, Set<Node>>();
    for (const n of list) {
      const ps = new Set<Node>();
      for (const r of n.refs) for (const p of r.preds) ps.add(p);
      predSet.set(n, ps);
      indeg.set(n, ps.size);
    }
    const done = new Set<Node>();
    const queue: Node[] = list.filter((n) => indeg.get(n) === 0);
    const drain = () => {
      for (let i = 0; i < queue.length; i++) {
        const n = queue[i]!;
        if (done.has(n)) continue;
        done.add(n);
        order.push(n);
        for (const s of n.succs) {
          if (done.has(s)) continue;
          indeg.set(s, indeg.get(s)! - 1);
          if (indeg.get(s) === 0) queue.push(s);
        }
      }
      queue.length = 0;
    };
    drain();
    while (done.size < list.length) {
      const rest = list.filter((n) => !done.has(n));
      const sccs = stronglyConnected(rest, (n) => [...predSet.get(n)!].filter((p) => !done.has(p)));
      const cyclic = sccs.filter(
        (c) => c.length > 1 || [...predSet.get(c[0]!)!].includes(c[0]!)
      );
      if (!cyclic.length) {
        // Cannot happen (what is left always holds a loop); keep the rest put.
        for (const n of rest) {
          n.fixed ??= "loop";
          done.add(n);
          order.push(n);
        }
        break;
      }
      for (const c of cyclic) {
        const members = [...c].sort((a, b) => a.index - b.index);
        loops.push({ ids: members.map((m) => m.t.id), titles: members.map((m) => m.t.title) });
        for (const m of members) {
          if (m.auto && !m.fixed) {
            skipped.push({ taskId: m.t.id, title: m.t.title, why: "is in a loop of links" });
          }
          m.fixed ??= "loop";
          m.started = false;
          done.add(m);
          order.push(m);
          for (const s of m.succs) {
            if (done.has(s)) continue;
            indeg.set(s, indeg.get(s)! - 1);
            if (indeg.get(s) === 0) queue.push(s);
          }
        }
      }
      drain();
    }
  }

  const movedIds = new Set<string>();
  const projectStart = validIso(input.projectStart) ? iso(input.projectStart!) : null;
  const statusDate = validIso(input.statusDate) ? iso(input.statusDate!) : null;
  const statusTime = validIso(input.statusDate) ? splitMoment(input.statusDate!).time : null;
  const statusMoment = statusDate ? momentOf(statusDate, statusTime) : null;
  // Where work left resumes: only when Update Project asks (1.51).
  const resumeMoment = input.resumeRemaining ? statusMoment : null;
  const resumeDate = input.resumeRemaining ? statusDate : null;
  const holds: Record<string, AutoHold> = {};

  /**
   * A part-day task under way (1.25): its start is history; the work left
   * (its share of the working minutes) resumes at the status moment, which
   * may carry a time, so its finish can move later, never earlier.
   */
  const startedPartDay = (n: Node) => {
    const t = n.t;
    const actual = validIso(t.actual_start);
    const sDate = actual ? iso(t.actual_start!) : iso(t.start!);
    const sTime = normalizeTime(actual ? t.actual_start_time : t.start_time);
    const sOff = toWorkOffset(sDate, sTime, n.clock);
    const startMoment = momentOf(sDate, sTime);
    let fx = finishFor(n, sOff);
    let driver: AutoDriver =
      actual && startMoment !== momentOf(iso(t.start!), normalizeTime(t.start_time))
        ? { kind: "actual_start", date: startMoment }
        : { kind: "duration", days: round6(n.d) };
    const done = Math.min(99, Math.max(0, t.progress ?? 0)) / 100;
    if (resumeMoment) {
      const leftMin = Math.max(1, Math.round(n.minutes * (1 - done)));
      const resume = Math.max(at(n, resumeMoment), startBefore(n.clock, fx, leftMin));
      const end = finishAfter(n.clock, resume, leftMin);
      if (end > fx + 1e-9) {
        fx = end;
        driver = { kind: "remaining", date: resumeMoment, days: round6(n.d * (1 - done)) };
      }
    }
    // Finish-side links still bind what is left.
    for (const r of n.refs) {
      if (r.type !== "FF" && r.type !== "SF") continue;
      let bound = -Infinity;
      let date = "";
      for (const p of r.preds) {
        const pos = p.pos!;
        const b = at(n, r.type === "FF" ? pos.fBound : pos.sBound);
        if (b > bound) {
          bound = b;
          date = r.type === "FF" ? momentOf(pos.finish, pos.finishTime) : momentOf(pos.start, pos.startTime);
        }
      }
      if (bound + r.lag > fx + 1e-9) {
        fx = bound + r.lag;
        driver = {
          kind: "link",
          taskId: r.ownerId,
          title: r.ownerTitle,
          type: r.type,
          lag: r.lag,
          ...(r.lagHours != null ? { lagHours: r.lagHours } : {}),
          date,
          moved: r.preds.some((p) => movedIds.has(p.t.id)),
          milestone: false,
        };
      }
    }
    n.pos = timedPos(n, sOff, fx);
    n.driver = driver;
    if (!samePos(n.pos, stored(n))) movedIds.add(t.id);
  };

  /** The earliest start the links allow, on n's axis, and which link binds. */
  const linkStart = (n: Node) => {
    let best: number | null = null;
    let driver: AutoDriver | null = null;
    let finishSide = false;
    for (const r of n.refs) {
      let pS = Infinity;
      let pF = -Infinity;
      let sDate = "";
      let fDate = "";
      let moved = false;
      for (const p of r.preds) {
        const pos = p.pos!;
        const ps = at(n, pos.sBound);
        const pf = at(n, pos.fBound);
        if (ps < pS) {
          pS = ps;
          sDate = momentOf(pos.start, pos.startTime);
        }
        if (pf > pF) {
          pF = pf;
          fDate = momentOf(pos.finish, pos.finishTime);
        }
        if (movedIds.has(p.t.id)) moved = true;
      }
      const fromFinish = r.type === "FS" || r.type === "FF";
      const req =
        r.type === "FS"
          ? pF + r.lag
          : r.type === "SS"
            ? pS + r.lag
            : r.type === "FF"
              ? startFor(n, pF + r.lag)
              : startFor(n, pS + r.lag);
      if (best == null || req > best) {
        best = req;
        finishSide = fromFinish;
        const milestone = !r.summary && r.preds.length === 1 && r.preds[0]!.milestone;
        driver = {
          kind: "link",
          taskId: r.ownerId,
          title: r.ownerTitle,
          type: r.type,
          lag: r.lag,
          ...(r.lagHours != null ? { lagHours: r.lagHours } : {}),
          date: fromFinish ? fDate : sDate,
          moved,
          milestone,
        };
      }
    }
    return { start: best, driver, finishSide };
  };

  // cpm.ts's rule: a finish constraint counts from the end of its date.
  const constraintOffset = (n: Node, type: string, date: string) =>
    FINISH_CONSTRAINTS.has(type) ? n.axis.index(nextDay(date)) : n.axis.index(date);

  // --- forward pass --------------------------------------------------------
  for (const n of order) {
    const t = n.t;
    if (n.fixed) {
      n.pos = stored(n);
      continue;
    }
    if (n.started && n.timed) {
      startedPartDay(n);
      continue;
    }
    if (n.started) {
      // Under way: the start is history; only the work left is scheduled.
      const s0 = validIso(t.actual_start) ? iso(t.actual_start!) : iso(t.start!);
      const sIdx = n.axis.index(s0);
      const startDay = n.axis.at(sIdx);
      let fx = sIdx + Math.max(1, n.d);
      let driver: AutoDriver =
        startDay !== iso(t.start!) ? { kind: "actual_start", date: startDay } : { kind: "duration", days: Math.max(1, n.d) };
      const left = Math.max(1, Math.ceil(Math.max(1, n.d) * (1 - Math.min(99, Math.max(0, t.progress ?? 0)) / 100) - 1e-9));
      if (resumeDate) {
        const resume = Math.max(n.axis.index(resumeDate), sIdx + Math.max(1, n.d) - left);
        if (resume + left > fx) {
          fx = resume + left;
          driver = { kind: "remaining", date: n.axis.at(n.axis.index(resumeDate)), days: left };
        }
      }
      // Finish-side links still bind what is left.
      for (const r of n.refs) {
        if (r.type !== "FF" && r.type !== "SF") continue;
        let bound = -Infinity;
        let date = "";
        for (const p of r.preds) {
          const b = n.axis.index(r.type === "FF" ? p.pos!.fBound : p.pos!.sBound);
          if (b > bound) {
            bound = b;
            date = r.type === "FF" ? p.pos!.finish : p.pos!.start;
          }
        }
        if (bound + r.lag > fx) {
          fx = bound + r.lag;
          driver = {
            kind: "link",
            taskId: r.ownerId,
            title: r.ownerTitle,
            type: r.type,
            lag: r.lag,
            date,
            moved: r.preds.some((p) => movedIds.has(p.t.id)),
            milestone: false,
          };
        }
      }
      const finish = n.axis.at(Math.max(sIdx, fx - 1));
      n.pos = { start: startDay, finish, startTime: null, finishTime: null, sBound: startDay, fBound: nextDay(finish) };
      n.driver = driver;
      if (n.pos.start !== iso(t.start!) || n.pos.finish !== stored(n).finish) movedIds.add(t.id);
      continue;
    }

    const hold = input.holds?.starts[t.id];
    const holdAs = input.holds?.as ?? null;
    const links = linkStart(n);
    let s: number;
    let driver: AutoDriver;
    let finishSide = links.finishSide;
    if (links.start != null) {
      s = links.start;
      driver = links.driver!;
    } else {
      const anchor = projectStart ?? iso(t.start!);
      s = n.axis.index(anchor);
      driver = { kind: "project_start", date: n.axis.at(s) };
      finishSide = false;
    }

    const ctype = (t.constraint_type ?? "ASAP").toUpperCase();
    const cdate = validIso(t.constraint_date) ? iso(t.constraint_date!) : null;
    const replaceConstraint = hold && holdAs === "snet";
    if (cdate && !replaceConstraint && CONSTRAINT_WORDS[ctype]) {
      const off = constraintOffset(n, ctype, cdate);
      const before = s;
      if (ctype === "SNET") s = Math.max(s, off);
      else if (ctype === "MSO") s = off;
      else if (ctype === "FNET") s = Math.max(s, startFor(n, off));
      else if (ctype === "MFO") s = startFor(n, off);
      else if (ctype === "SNLT") s = Math.min(s, off);
      else if (ctype === "FNLT") s = Math.min(s, startFor(n, off));
      if (s !== before || ctype === "MSO" || ctype === "MFO") {
        driver = { kind: "constraint", type: ctype, date: cdate };
        finishSide = FINISH_CONSTRAINTS.has(ctype);
      }
    }

    let delay = 0;
    if (hold) {
      // A part-day task held at a time (levelling by the hour, 1.42).
      const target = n.timed && hold.length > 10 ? at(n, hold) : n.axis.index(iso(hold));
      if (holdAs === "delay") {
        delay = n.timed ? roundDelay(Math.max(0, target - s)) : Math.max(0, target - s);
        holds[t.id] = { leveling_delay: delay };
      } else {
        holds[t.id] = { constraint_date: n.axis.at(target) };
        if (target > s) {
          s = target;
          driver = { kind: "constraint", type: "SNET", date: n.axis.at(target) };
          finishSide = false;
        }
      }
    } else if (ctype !== "MSO" && ctype !== "MFO") {
      // Whole working days; a part-day task keeps a part of a day (1.42).
      delay = n.timed ? roundDelay(Math.max(0, t.leveling_delay ?? 0)) : Math.max(0, Math.round(t.leveling_delay ?? 0));
    }
    if (delay > 0) {
      s += delay;
      finishSide = false;
    }
    n.delay = delay;
    n.pos = placeAt(n, s, finishSide);
    n.driver = driver;
    const was = stored(n);
    if (!samePos(n.pos, was)) movedIds.add(t.id);
  }

  // --- As Late As Possible, latest first -----------------------------------
  const finishOf = (nodesIn: Node[]) =>
    nodesIn
      .filter((n) => !inactive(n.t) && n.pos)
      .map((n) => n.pos!.finish)
      .sort()
      .at(-1) ?? null;
  const forwardFinish = finishOf(list);
  for (let i = order.length - 1; i >= 0; i--) {
    const n = order[i]!;
    const t = n.t;
    if (n.fixed || n.started || !n.pos) continue;
    if ((t.constraint_type ?? "").toUpperCase() !== "ALAP") continue;
    if (input.holds?.starts[t.id]) continue;
    let lf = forwardFinish ? n.axis.index(nextDay(forwardFinish)) : Infinity;
    let driver: AutoDriver = { kind: "alap", taskId: null, title: null, date: forwardFinish ?? n.pos.finish };
    for (const q of n.succs) {
      if (!q.pos) continue;
      for (const r of q.refs) {
        if (!r.preds.includes(n)) continue;
        const qs = at(n, q.pos.sBound);
        const qf = at(n, q.pos.fBound);
        const cap =
          r.type === "FS"
            ? qs - r.lag
            : r.type === "SS"
              ? finishFor(n, qs - r.lag)
              : r.type === "FF"
                ? qf - r.lag
                : finishFor(n, qf - r.lag);
        if (cap < lf) {
          lf = cap;
          driver = { kind: "alap", taskId: q.t.id, title: q.t.title, date: q.pos.start };
        }
      }
    }
    if (validIso(t.deadline)) {
      const cap = n.axis.index(nextDay(iso(t.deadline!)));
      if (cap < lf) {
        lf = cap;
        driver = { kind: "deadline", date: iso(t.deadline!) };
      }
    }
    if (!Number.isFinite(lf)) continue;
    const early = at(n, n.pos.sBound);
    const late = n.milestone ? lf : startFor(n, lf);
    if (late <= early + 1e-9) continue;
    n.pos = placeAt(n, late, n.milestone);
    n.driver = driver;
    const was = stored(n);
    if (!samePos(n.pos, was)) movedIds.add(t.id);
  }

  return withoutSteps({ list, loops, skipped, holds, steps: expanded.steps, stepNodes: new Map() }, movedIds);
}

/**
 * Elapsed lags (1.36): take the hidden steps out of a run, and point what
 * a step drove at the step's predecessor, with the elapsed lag.
 */
function withoutSteps(r: Run, movedIds: ReadonlySet<string>): Run {
  if (!r.steps.size) return r;
  const stepNodes = new Map<string, Node>();
  for (const n of r.list) if (isElapsedStep(n.t.id)) stepNodes.set(n.t.id, n);
  for (const n of r.list) {
    const d = n.driver;
    if (d?.kind !== "link" || !isElapsedStep(d.taskId)) continue;
    const info = r.steps.get(d.taskId);
    const step = stepNodes.get(d.taskId);
    if (!info) continue;
    const via = step?.driver?.kind === "link" ? step.driver : null;
    const fromStart = info.type === "SS" || info.type === "SF";
    n.driver = {
      kind: "link",
      taskId: info.predId,
      title: via?.title ?? d.title,
      type: info.type,
      lag: 0,
      elapsedHours: Math.round(info.days * 24 * 100) / 100,
      date: via?.date ?? (step?.pos ? (fromStart ? step.pos.start : step.pos.finish) : d.date),
      moved: via?.moved ?? movedIds.has(info.predId),
      milestone: via?.milestone ?? false,
    };
  }
  return {
    list: r.list.filter((n) => !isElapsedStep(n.t.id)),
    loops: r.loops
      .map((l) => {
        const keep = l.ids.map((id, i) => [id, l.titles[i]!] as const).filter(([id]) => !isElapsedStep(id));
        return { ids: keep.map(([id]) => id), titles: keep.map(([, t]) => t) };
      })
      .filter((l) => l.ids.length),
    skipped: r.skipped.filter((s) => !isElapsedStep(s.taskId)),
    holds: Object.fromEntries(Object.entries(r.holds).filter(([id]) => !isElapsedStep(id))),
    steps: r.steps,
    stepNodes,
  };
}

/** Tarjan's strongly connected components over `nodes` (edges = predecessors). */
function stronglyConnected<T>(nodes: T[], edges: (n: T) => T[]): T[][] {
  const index = new Map<T, number>();
  const low = new Map<T, number>();
  const onStack = new Set<T>();
  const stack: T[] = [];
  const out: T[][] = [];
  const inSet = new Set(nodes);
  let counter = 0;
  // Iterative to stay safe on long chains.
  for (const root of nodes) {
    if (index.has(root)) continue;
    const work: { n: T; i: number; next: T[] }[] = [];
    const open = (n: T) => {
      index.set(n, counter);
      low.set(n, counter);
      counter += 1;
      stack.push(n);
      onStack.add(n);
      work.push({ n, i: 0, next: edges(n).filter((m) => inSet.has(m)) });
    };
    open(root);
    while (work.length) {
      const top = work[work.length - 1]!;
      if (top.i < top.next.length) {
        const m = top.next[top.i++]!;
        if (!index.has(m)) open(m);
        else if (onStack.has(m)) low.set(top.n, Math.min(low.get(top.n)!, index.get(m)!));
        continue;
      }
      work.pop();
      if (work.length) {
        const parent = work[work.length - 1]!.n;
        low.set(parent, Math.min(low.get(parent)!, low.get(top.n)!));
      }
      if (low.get(top.n) === index.get(top.n)) {
        const comp: T[] = [];
        let m: T;
        do {
          m = stack.pop()!;
          onStack.delete(m);
          comp.push(m);
        } while (m !== top.n);
        out.push(comp);
      }
    }
  }
  return out;
}

// --------------------------------------------------------- broken links

export type LinkWarning = {
  taskId: string;
  predId: string;
  predTitle: string;
  type: LinkType;
  lag: number;
  /** Working days the task is too early by (on its calendar); fractional for part days. */
  days: number;
  /** "Starts 2 days before 'Pour slab L2' finishes". */
  text: string;
};

export type LinkFix = {
  /** Earliest dates every link allows (the task keeps its working days). */
  start: string;
  finish: string;
  /** Part-day times for those dates, when they are not the day's start or end. */
  start_time?: string;
  end_time?: string;
  warnings: LinkWarning[];
  /** A manual task: Respect links can move it (an automatic one is held by its constraint). */
  fixable: boolean;
};

/**
 * Links a task's dates break: manual tasks (which keep their dates), and
 * automatic tasks a hard constraint holds early. Tasks under way, finished
 * or cancelled are history and left out. Predecessors count where they sit:
 * stored for fixed tasks, scheduled for automatic ones. Each comes with the
 * earliest dates that respect every link (Respect links).
 */
export function linkWarnings(
  input: Pick<AutoScheduleInput, "tasks" | "projectStart" | "statusDate">
): Record<string, LinkFix> {
  const { list, steps } = run(input);
  const out: Record<string, LinkFix> = {};
  for (const n of list) {
    const t = n.t;
    if (!n.pos || finished(t) || inactive(t) || t.date_locked || underWay(t)) continue;
    // Automatic tasks follow their links unless a constraint holds them.
    if (!n.fixed && n.driver?.kind !== "constraint") continue;
    const s = at(n, n.pos.sBound);
    let need = -Infinity;
    const warnings: LinkWarning[] = [];
    for (const r of n.refs) {
      let pS = Infinity;
      let pF = -Infinity;
      for (const p of r.preds) {
        pS = Math.min(pS, at(n, p.pos!.sBound));
        pF = Math.max(pF, at(n, p.pos!.fBound));
      }
      const req =
        r.type === "FS"
          ? pF + r.lag
          : r.type === "SS"
            ? pS + r.lag
            : r.type === "FF"
              ? startFor(n, pF + r.lag)
              : startFor(n, pS + r.lag);
      need = Math.max(need, req);
      const short = round6(req - s);
      if (short <= 1e-6) continue;
      const name = quote(r.ownerTitle);
      const k = isWhole(short)
        ? plural(Math.round(short), "day")
        : hoursWords(clockMinutesBetween(n.clock, n.pos.sBound, placeAt(n, req, false).sBound) / 60);
      // An elapsed lag (1.36) is a hidden step: name its predecessor and the lag.
      const step = isElapsedStep(r.ownerId) ? steps.get(r.ownerId) : undefined;
      const type = step?.type ?? r.type;
      const natural = step
        ? `${type === "FS" || type === "SS" ? "Starts" : "Finishes"} ${k} too early: it waits ${elapsedLagText(step.days)} after ${name} ${type === "FS" || type === "FF" ? "finishes" : "starts"}`
        : type === "FS"
          ? `Starts ${k} before ${name} finishes`
          : type === "SS"
            ? `Starts ${k} before ${name} starts`
            : type === "FF"
              ? `Finishes ${k} before ${name} finishes`
              : `Finishes ${k} before ${name} starts`;
      warnings.push({
        taskId: t.id,
        predId: step?.predId ?? r.ownerId,
        predTitle: r.ownerTitle,
        type,
        lag: r.lag,
        days: short,
        text: step ? natural : `${natural}${lagWords(r.lag, r.lagHours)}`,
      });
    }
    if (!warnings.length || !Number.isFinite(need)) continue;
    const fix = placeAt(n, need, false);
    out[t.id] = {
      start: fix.start,
      finish: fix.finish,
      ...timesOf(fix),
      warnings,
      fixable: n.fixed === "manual",
    };
  }
  return out;
}
