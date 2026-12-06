/**
 * Resource levelling: delay tasks until no work resource is booked above its
 * availability, and say why each task moved.
 *
 * Pure (no I/O, no stores). `levelProjectAction` feeds it a project's tasks,
 * resources and assignments plus the time the same people are booked on other
 * projects, writes the moves into the what-if draft, and Apply promotes them
 * through the audited date change.
 *
 * ## How it works
 *
 * A serial schedule, one task at a time, by the working day:
 *
 * 1. Tasks that must not move are booked first, where they are:
 *    - locked dates (`date_locked`);
 *    - "must start on" / "must finish on" (MSO / MFO);
 *    - contract deadlines and time-bar tasks (`contract_deadline_id`,
 *      `is_time_bar`);
 *    - tasks under way (their start has happened) and finished tasks;
 *    - tasks in a loop of links.
 *    So is time the same person is booked on other projects
 *    (`foldOrgResources`: one pool per `user_id`).
 *    - priority 1000, Project's "Do not level" (1.41).
 * 2. The rest are placed once all their predecessors are placed, earliest
 *    start first, then least total float, then priority (0–1000, higher
 *    first; `level-priority.ts`), then id, so the same input always gives
 *    the same result. Order "Priority, Standard" puts priority first.
 * 3. Each task starts at its stored start or later (it is only ever delayed),
 *    and no earlier than its links allow given where its predecessors now
 *    are. If it is in scope, it slides on, one working day at a time, until
 *    every resource it needs has room on every day it works.
 *
 * ## Days, durations and links
 *
 * - A task keeps its working-day duration on its own calendar (the task's
 *   calendar, else the project's). A moved task starts on a working day.
 * - A resource counts on a day by the same rule as the over-allocation view
 *   (`workingDayTest`): resource and task calendars both, when both are set.
 * - The load on each day comes from the timephased engine
 *   (`spreadAssignment`): flat assignments load their units every working
 *   day; a contoured or hand-edited one keeps its shape when it moves (its
 *   load on the k-th working day of the task stays the same).
 * - Links are FS / SS / FF / SF with lag in working days on the successor's
 *   calendar, the same formulas as `computeCpm` (finish exclusive). A link the
 *   stored dates already break is not repaired, and not made worse: its
 *   shortfall is carried as a tolerance, so levelling only moves a task for
 *   resources or because a predecessor moved.
 * - Links on a summary task apply to its leaf tasks. Summary bars roll up on
 *   the Gantt, so summaries are not moved themselves.
 * - "Start no later than" and "finish no later than" are upper limits.
 *   "Start/finish no earlier than" need nothing: a later date only helps.
 *
 * ## Modes
 *
 * - `within_float`: the project finish never moves. Every task gets a latest
 *   start (a backward pass from the finish, protected tasks, "no later
 *   than" dates and deadlines); a task that cannot fit before it stays put
 *   and is listed as a conflict. A deadline is protected here: levelling
 *   never pushes a task (or a predecessor that would push it) past it.
 * - Deadlines are softer than "no later than" dates: in `allow_finish` a
 *   task may still slide past one, and its move says so.
 * - `allow_finish`: tasks slide as far as they need, except past a protected
 *   task or a "no later than" date.
 *
 * ## Split tasks
 *
 * - A task already split (`segments`) moves as a whole and keeps its pauses
 *   in working days; it loads its resources only inside its pieces. Links
 *   use its span (first start to last finish), as CPM does.
 * - "Let levelling split tasks" (`options.split`, off by default): when a
 *   resource is busy partway through a task, the task pauses on those days
 *   instead of being delayed whole, when that finishes it sooner. Limits:
 *   every piece is at least `minPieceDays` working days (default 2); at
 *   most `maxSplits` pauses per task (default 2); work up to the status
 *   date is never paused (a task under way may pause only after it; its
 *   start never moves); the same latest dates as delaying (deadlines in
 *   "Only within float", "no later than" dates, protected successors).
 *   Every pause says why: "Paused 12–14 Jan: Crane crew on 'Pour slab L2'".
 *
 * ## Part days (release I)
 *
 * - Load is counted in daily buckets with fractional use: a task with times
 *   loads only its share of its first and last days (a 4 h job at 100 % is
 *   0.5 of an 8 h day), so two 4 h jobs on one day fit a resource at 100 %.
 * - Moves stay whole working days and a moved task keeps its times.
 * - Limit: a clash inside a single day (two 4 h jobs both 08:00–12:00 on a
 *   one-person crew) is not seen, because the day's total fits. Levelling
 *   does not resolve clashes within a day; place those by hand.
 */
import { unitsByDay, type AvailabilityPeriod } from "@/lib/schedule/availability";
import { DO_NOT_LEVEL, levelPriorityOf, type LevelOrder } from "@/lib/schedule/level-priority";
import type { Contour } from "@/lib/schedule/contours";
import {
  foldOrgResources,
  type OverallocResource,
} from "@/lib/schedule/overallocation";
import {
  normalizeSegments,
  pauseLabel,
  type SegmentSource,
} from "@/lib/schedule/segments";
import { assignmentHoursTest, spreadAssignment, type DayHours } from "@/lib/schedule/timephased";
import { isWorkingDay, type WorkCalendar } from "@/lib/working-days";

export const LEVEL_MODES = ["within_float", "allow_finish"] as const;
export type LevelMode = (typeof LEVEL_MODES)[number];

export const LEVEL_MODE_LABEL: Record<LevelMode, string> = {
  within_float: "Only within float",
  allow_finish: "Allow the finish to move",
};

export const LEVEL_MODE_HINT: Record<LevelMode, string> = {
  within_float:
    "The finish date stays put. Clashes that need more time than the float allows are listed, not fixed.",
  allow_finish:
    "Tasks move as far as they need to, and the finish date can move later.",
};

type LinkType = "FS" | "SS" | "FF" | "SF";

export type LevelTask = {
  id: string;
  title: string;
  start: string | null;
  /** Inclusive last day. */
  finish: string | null;
  parent_id?: string | null;
  /** The calendar the task runs on (its own, else the project's). Null = Monday–Friday less T&T holidays. */
  calendar?: WorkCalendar | null;
  /** True when `calendar` is the task's own, not the project's (decides the resource-day rule). */
  ownCalendar?: boolean;
  /** Hours per day on the task's calendar (8 when unset): contoured hours ÷ this = load. */
  hoursPerDay?: number | null;
  /** Predecessors. Lag in working days. */
  links?: { id: string; type?: string | null; lag?: number | null }[];
  constraint_type?: string | null;
  constraint_date?: string | null;
  priority?: string | null;
  /** Project's Priority, 0–1000 (1.41); null = from `priority`. 1000 = do not level. */
  level_priority?: number | null;
  status?: string | null;
  progress?: number | null;
  actual_start?: string | null;
  milestone?: boolean | null;
  date_locked?: boolean | null;
  contract_deadline_id?: string | null;
  is_time_bar?: boolean | null;
  /** Deadline (YYYY-MM-DD), the contract's when the task has one. Never moves the task. */
  deadline?: string | null;
  /** A split task's pieces (`task_segments`); it moves whole and keeps its pauses. */
  segments?: readonly LevelSegment[] | null;
  /**
   * Part-day dates (release I): a task with times loads only its share of
   * its first and last days, and keeps its times when it moves (moves are
   * whole working days).
   */
  start_time?: string | null;
  end_time?: string | null;
};

export type LevelSegment = {
  start: string;
  finish: string;
  reason?: string | null;
  source?: SegmentSource | null;
};

/** Defaults for "Let levelling split tasks". */
export const LEVEL_SPLIT_MIN_PIECE_DAYS = 2;
export const LEVEL_SPLIT_MAX_SPLITS = 2;

export type LevelResource = {
  id: string;
  name: string;
  /** Only `work` resources are levelled (null reads as work). */
  type?: string | null;
  /** 1 = 100%. Null or 0 reads as 1. */
  max_units?: number | null;
  /** Units over time (1.40); none = `max_units` for all time. */
  availability?: readonly AvailabilityPeriod[] | null;
  /** Directory person: the same person on other projects shares one pool. */
  user_id?: string | null;
  /** The resource's own calendar, if any. */
  calendar?: WorkCalendar | null;
};

export type LevelAssignment = {
  task_id: string;
  resource_id: string;
  /** 1 = 100%. */
  units: number;
  work_hours?: number | null;
  contour?: Contour | string | null;
  /** Days a person typed (schedule_assignment_days). */
  days?: readonly DayHours[] | null;
  overtime_hours?: number | null;
};

/** One day a person is booked on another project. */
export type LevelBooking = {
  user_id: string;
  /** ISO date. */
  date: string;
  units: number;
  /** The other task's title. */
  title: string;
  /** The other project, as people know it ("JTY · Jetty works"). */
  project: string;
};

export type LevelOptions = {
  mode: LevelMode;
  /** Levelling order (1.41): "standard" (default) or "priority" first. */
  order?: LevelOrder | null;
  /** Only tasks starting on or after this date are delayed for resources. */
  from?: string | null;
  /** Only tasks starting on or before this date are delayed for resources. */
  to?: string | null;
  /** Only clashes on these resources are resolved. Empty or null = all. */
  resourceIds?: string[] | null;
  /**
   * Let levelling split tasks: pause a task on the days a resource is busy
   * instead of delaying all of it. Off by default.
   */
  split?: boolean | null;
  /** Shortest piece a split may leave, in working days (default 2). */
  minPieceDays?: number | null;
  /** Most pauses levelling adds to one task (default 2). */
  maxSplits?: number | null;
  /** Work up to and including this day is in the past and never paused (YYYY-MM-DD). */
  statusDate?: string | null;
};

export type LevelInput = {
  tasks: LevelTask[];
  resources: LevelResource[];
  assignments: LevelAssignment[];
  /** Time the same people are booked on other projects. */
  bookings?: LevelBooking[];
  /** For the finish-date change, in working days. */
  projectCalendar?: WorkCalendar | null;
  options: LevelOptions;
};

export type LevelMove = {
  taskId: string;
  title: string;
  from: { start: string; finish: string };
  to: { start: string; finish: string };
  /** Working days later, on the task's calendar. */
  days: number;
  cause: "resource" | "logic" | "both";
  /** The resource that was busy (cause resource/both). */
  resourceId: string | null;
  resourceName: string | null;
  /** The task holding that resource; null when it is on another project. */
  blockedById: string | null;
  blockedByTitle: string | null;
  /** The predecessor that moved and pushed this task (cause logic/both). */
  waitsForId: string | null;
  waitsForTitle: string | null;
  /** "Delayed 3 working days: Crane crew busy on 'Pour slab L2'". */
  reason: string;
  /** Working days the finish moved (differs from `days` when the task is split). */
  finishDays?: number;
  /** Levelling paused the task: these are its pieces after levelling (the pause reason sits on the piece after it). */
  segments?: LevelSegment[];
  /** "Paused 12–14 Jan: Crane crew on 'Pour slab L2'", one per pause levelling added. */
  pauses?: string[];
};

export type LevelConflict = {
  /** The task that could not be fitted, else the first of the clashing tasks. */
  taskId: string | null;
  title: string;
  resourceId: string;
  resourceName: string;
  /** First and last over-booked day (ISO) and how many there are. */
  first: string;
  last: string;
  days: number;
  /** Plain words: what clashes and why it was left. */
  reason: string;
};

export type LevelProtected = {
  taskId: string;
  title: string;
  /** "Contract deadline", "Under way", … */
  why: string;
};

export type LevelResourceSummary = {
  resourceId: string;
  name: string;
  /** Over-booked days before and after levelling (in scope and dates). */
  before: number;
  after: number;
};

export type LevelResult = {
  mode: LevelMode;
  moves: LevelMove[];
  conflicts: LevelConflict[];
  /** Tasks with in-scope resources that levelling may not move. */
  protected: LevelProtected[];
  finish: {
    before: string | null;
    after: string | null;
    /** Working days on the project calendar; 0 = unchanged. */
    days: number;
  };
  resources: LevelResourceSummary[];
};

// ------------------------------------------------------------------ helpers

const DAY_MS = 86_400_000;
const EPS = 1e-9;
/** How far a task may slide looking for room (about ten years of working days). */
export const LEVEL_HORIZON_DAYS = 2600;

function dayNum(iso: string): number {
  return Math.floor(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY_MS);
}

function isoOf(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

function validIso(v: string | null | undefined): v is string {
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) && Number.isFinite(dayNum(v));
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const quote = (s: string) => `'${s}'`;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "8 Feb 2027" (no locale or time zone involved). */
function dayLabel(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return `${d} ${MONTHS[(m ?? 1) - 1]} ${y}`;
}


function linkTypeOf(raw: string | null | undefined): LinkType {
  const t = (raw ?? "FS").toUpperCase();
  return t === "SS" || t === "FF" || t === "SF" ? t : "FS";
}

function lagOf(raw: number | null | undefined): number {
  return typeof raw === "number" && Number.isFinite(raw) ? Math.trunc(raw) : 0;
}

/**
 * Working-day index on one calendar. `idx(day)` = working days strictly
 * before `day` (counted from `base`), so a working day's index is its
 * position and a non-working day maps to the next working day.
 * `dayAt(k)` = the working day with index k.
 */
class CalIndex {
  private readonly works: (day: number) => boolean;
  private readonly flags: boolean[] = [];
  /** prefix[i] = working days in [base, base + i). */
  private readonly prefix: number[] = [0];
  private readonly working: number[] = [];

  constructor(
    cal: WorkCalendar | null | undefined,
    private readonly base: number
  ) {
    // A calendar with no working day at all would never place anything:
    // read it as every day working, as finishFromDuration falls back to.
    const none =
      cal != null &&
      cal.weekdays.length === 7 &&
      cal.weekdays.every((w) => !w) &&
      !cal.exceptions.some((e) => e.working);
    this.works = none ? () => true : (day) => isWorkingDay(isoOf(day), cal);
  }

  private extendTo(day: number) {
    while (this.base + this.flags.length <= day) {
      const d = this.base + this.flags.length;
      const on = this.works(d);
      this.flags.push(on);
      this.prefix.push(this.prefix[this.prefix.length - 1]! + (on ? 1 : 0));
      if (on) this.working.push(d);
    }
  }

  isWorking(day: number): boolean {
    if (day < this.base) return this.works(day);
    this.extendTo(day);
    return this.flags[day - this.base]!;
  }

  idx(day: number): number {
    if (day <= this.base) return 0;
    this.extendTo(day - 1);
    return this.prefix[day - this.base]!;
  }

  dayAt(k: number): number {
    const i = Math.max(0, Math.floor(k));
    const limit = this.base + 366 * 60;
    while (this.working.length <= i && this.base + this.flags.length < limit) {
      this.extendTo(this.base + this.flags.length + 63);
    }
    return this.working[i] ?? this.base + i;
  }
}

type FixedWhy =
  | "date_locked"
  | "time_bar"
  | "deadline"
  | "MSO"
  | "MFO"
  | "finished"
  | "started"
  | "loop"
  | "do_not_level";

/** "… which is under way". */
const FIXED_PHRASE: Record<FixedWhy, string> = {
  date_locked: "has locked dates",
  time_bar: "is a time-bar task",
  deadline: "is a contract deadline",
  MSO: "must start on a set date",
  MFO: "must finish on a set date",
  finished: "is finished",
  started: "is under way",
  loop: "is in a loop of links",
  do_not_level: "has priority 1000 (do not level)",
};

/** The protected list in the dialog. */
const FIXED_LABEL: Record<FixedWhy, string> = {
  date_locked: "Dates locked",
  time_bar: "Time bar",
  deadline: "Contract deadline",
  MSO: "Must start on a set date",
  MFO: "Must finish on a set date",
  finished: "Finished",
  started: "Under way",
  loop: "Loop of links",
  do_not_level: "Priority 1000 (do not level)",
};

type Pool = {
  key: string;
  name: string;
  cap: number;
  /** Units available on a day (availability periods, 1.40); `cap` when it never changes. */
  capAt: (day: number) => number;
  resourceIds: string[];
  inScope: boolean;
};

type Use = {
  pool: Pool;
  /** The resource assigned (one of the pool's). */
  resource: LevelResource;
  /** Flat: the load every working day. Shaped: the peak. */
  units: number;
  /** Load on each working day of the task, in order (contoured or typed); null = flat. */
  profile: number[] | null;
  /** Does this resource work on `day` for this task? */
  works: (day: number) => boolean;
};

/** Calendar-day ranges a task works in (one for an unsplit task), inclusive. */
type Pieces = readonly (readonly [number, number])[];

/** The load a use puts on each of its working days inside the pieces. */
function loadsOn(u: Use, pieces: Pieces): [number, number][] {
  const out: [number, number][] = [];
  for (const [s, f] of pieces) for (let day = s; day <= f; day++) if (u.works(day)) out.push([day, u.units]);
  const p = u.profile;
  if (p && out.length) {
    // Same shape however many working days the new dates hold.
    const m = out.length;
    for (let k = 0; k < m; k++) out[k]![1] = p[Math.min(p.length - 1, Math.floor((k * p.length) / m))]!;
  }
  return out;
}

type Ref = {
  preds: Node[];
  type: LinkType;
  lag: number;
  /** Shortfall the stored dates already have on this link. */
  tol: number;
  /** Predecessor (or summary) id and title, for reasons. */
  id: string;
  title: string;
};

type Bound =
  | { kind: "none" }
  | { kind: "finish" }
  | { kind: "fixed"; node: Node }
  | { kind: "constraint"; node: Node; type: "SNLT" | "FNLT" }
  | { kind: "deadline"; node: Node };

type Node = {
  t: LevelTask;
  id: string;
  title: string;
  cal: CalIndex;
  /** Working-day duration (0 = milestone); a split task's span. */
  d: number;
  sDay: number;
  fDay: number;
  sIdx: number;
  /** A split task: its pieces as working-day offsets from its start, and as stored. */
  shape: [number, number][] | null;
  storedPieces: [number, number][] | null;
  storedSegments: LevelSegment[] | null;
  /** Latest start from the task's own dates (constraints, deadline), before protection. */
  ownUb: number;
  refs: Ref[];
  succs: Node[];
  uses: Use[];
  fixed: FixedWhy | null;
  /** May be delayed to make room on an in-scope resource. */
  levelable: boolean;
  /** Latest start allowed (working index), and what sets it. */
  ub: number;
  ubWhy: Bound;
  /** Latest start before the finish moves (total float = floatUb − sIdx). */
  floatUb: number;
  rank: number;
  // placement
  placed: boolean;
  pIdx: number;
  pS: number;
  pF: number;
  /** Where it works once placed (calendar-day ranges). */
  pPieces: Pieces;
  /** Levelling split it: the pieces as working-day index ranges, and why each pause. */
  pRanges: [number, number][] | null;
  pauseWhy: (Block | null)[];
  // explanation
  esFrom: Ref | null;
  blockAtEs: Block | null;
  failed: Bound | "horizon" | null;
};

type Holder = { node: Node | null; title: string; project: string | null; units: number };
type Cell = { units: number; holders: Holder[] };
type Ledger = Map<string, Map<number, Cell>>;
type Block = { use: Use; day: number; holder: Holder | null };

function book(ledger: Ledger, pool: string, day: number, holder: Holder) {
  let days = ledger.get(pool);
  if (!days) ledger.set(pool, (days = new Map()));
  const cell = days.get(day);
  if (cell) {
    cell.units += holder.units;
    cell.holders.push(holder);
  } else {
    days.set(day, { units: holder.units, holders: [holder] });
  }
}

/** Biggest share first, then this project's tasks, then by title. */
function mainHolder(cell: Cell | undefined): Holder | null {
  if (!cell?.holders.length) return null;
  return [...cell.holders].sort(
    (a, b) =>
      b.units - a.units ||
      Number(Boolean(b.node)) - Number(Boolean(a.node)) ||
      a.title.localeCompare(b.title) ||
      (a.node?.id ?? "").localeCompare(b.node?.id ?? "")
  )[0]!;
}

function fits(existing: number, units: number, cap: number) {
  // Not available that day (1.40): nothing fits.
  if (cap <= EPS) return units <= EPS;
  return existing + units <= cap + EPS || (units > cap + EPS && existing <= EPS);
}

// ------------------------------------------------------------------- engine

export function levelResources(input: LevelInput): LevelResult {
  const { options } = input;
  const mode: LevelMode = options.mode === "allow_finish" ? "allow_finish" : "within_float";
  const fromDay = validIso(options.from) ? dayNum(options.from) : -Infinity;
  const toDay = validIso(options.to) ? dayNum(options.to) : Infinity;
  const inWindow = (day: number) => day >= fromDay && day <= toDay;

  // --- tasks: active, dated, leaf ---------------------------------------
  const byId = new Map(input.tasks.map((t) => [t.id, t]));
  const children = new Map<string, LevelTask[]>();
  for (const t of input.tasks) {
    if (t.parent_id && byId.has(t.parent_id)) {
      const list = children.get(t.parent_id) ?? [];
      list.push(t);
      children.set(t.parent_id, list);
    }
  }
  const active = (t: LevelTask) =>
    t.status !== "cancelled" && t.status !== "na" && (validIso(t.start) || validIso(t.finish));
  const leaves = input.tasks
    .filter((t) => !children.has(t.id) && active(t))
    .sort((a, b) => a.id.localeCompare(b.id));

  let minDay = Infinity;
  for (const t of leaves) {
    for (const v of [t.start, t.finish, t.constraint_date]) {
      if (validIso(v)) minDay = Math.min(minDay, dayNum(v));
    }
  }
  for (const b of input.bookings ?? []) if (validIso(b.date)) minDay = Math.min(minDay, dayNum(b.date));
  const base = (Number.isFinite(minDay) ? minDay : dayNum("2000-01-01")) - 400;

  const calIndexes = new Map<WorkCalendar | null, CalIndex>();
  const indexOf = (cal: WorkCalendar | null | undefined) => {
    const key = cal ?? null;
    let ci = calIndexes.get(key);
    if (!ci) calIndexes.set(key, (ci = new CalIndex(key, base)));
    return ci;
  };

  // --- resources: one pool per person (foldOrgResources) or per resource ----
  const workRes = input.resources
    .filter((r) => !r.type || r.type === "work")
    .sort((a, b) => a.id.localeCompare(b.id));
  const resById = new Map(workRes.map((r) => [r.id, r]));
  const { resources: folded, remap } = foldOrgResources(
    workRes.map<OverallocResource>((r) => ({
      id: r.id,
      name: r.name,
      type: "work",
      max_units: r.max_units,
      user_id: r.user_id ?? null,
      ...(r.availability?.length ? { availability: r.availability } : {}),
    }))
  );
  const scopeIds = new Set((options.resourceIds ?? []).filter(Boolean));
  const pools = new Map<string, Pool>();
  for (const f of folded) {
    pools.set(f.id, {
      key: f.id,
      name: "",
      cap: f.max_units != null && f.max_units > 0 ? f.max_units : 1,
      capAt: (() => {
        const u = unitsByDay([f], dayNum);
        return u.constant != null ? () => u.constant! : u.at;
      })(),
      resourceIds: [],
      inScope: scopeIds.size === 0,
    });
  }
  for (const r of workRes) {
    const pool = pools.get(remap.get(r.id) ?? r.id)!;
    pool.resourceIds.push(r.id);
    pool.name = pool.name ? `${pool.name} / ${r.name}` : r.name;
    if (scopeIds.has(r.id)) pool.inScope = true;
  }

  // --- nodes -------------------------------------------------------------
  const nodes = new Map<string, Node>();
  for (const t of leaves) {
    const cal = indexOf(t.calendar);
    const segs = t.milestone ? [] : normalizeSegments(t.segments, (iso) => cal.isWorking(dayNum(iso)));
    let sDay = dayNum((validIso(t.start) ? t.start : t.finish)!);
    let fDay = Math.max(sDay, dayNum((validIso(t.finish) ? t.finish : t.start)!));
    if (segs.length) {
      // A split task spans its pieces.
      sDay = dayNum(segs[0]!.start);
      fDay = dayNum(segs[segs.length - 1]!.finish);
    }
    const sIdx = cal.idx(sDay);
    const d = t.milestone ? 0 : Math.max(1, cal.idx(fDay + 1) - sIdx);
    const storedPieces = segs.length
      ? segs.map((g) => [dayNum(g.start), dayNum(g.finish)] as [number, number])
      : null;
    nodes.set(t.id, {
      t,
      id: t.id,
      title: t.title || "Untitled task",
      cal,
      d,
      sDay,
      fDay,
      sIdx,
      shape: storedPieces
        ? storedPieces.map(([a, b]) => [cal.idx(a) - sIdx, cal.idx(b) - sIdx] as [number, number])
        : null,
      storedPieces,
      storedSegments: segs.length ? segs : null,
      ownUb: Infinity,
      refs: [],
      succs: [],
      uses: [],
      fixed: null,
      levelable: false,
      ub: Infinity,
      ubWhy: { kind: "none" },
      floatUb: Infinity,
      // Higher priority first: rank is the priority, negated.
      rank: -levelPriorityOf(t),
      placed: false,
      pIdx: sIdx,
      pS: sDay,
      pF: fDay,
      pPieces: storedPieces ?? [[sDay, fDay]],
      pRanges: null,
      pauseWhy: [],
      esFrom: null,
      blockAtEs: null,
      failed: null,
    });
  }
  const list = [...nodes.values()];

  // Leaf descendants of a task (itself when it is a leaf).
  const leafMemo = new Map<string, Node[]>();
  const leavesOf = (id: string, seen = new Set<string>()): Node[] => {
    const hit = leafMemo.get(id);
    if (hit) return hit;
    if (seen.has(id)) return [];
    seen.add(id);
    const own = nodes.get(id);
    const out = own
      ? [own]
      : (children.get(id) ?? []).flatMap((c) => leavesOf(c.id, seen));
    leafMemo.set(id, out);
    return out;
  };
  const ancestors = (t: LevelTask) => {
    const out: LevelTask[] = [];
    const seen = new Set<string>([t.id]);
    let p = t.parent_id ? byId.get(t.parent_id) : undefined;
    while (p && !seen.has(p.id)) {
      out.push(p);
      seen.add(p.id);
      p = p.parent_id ? byId.get(p.parent_id) : undefined;
    }
    return out;
  };

  // Links: the task's own plus its summaries' (a summary's link binds its leaves).
  for (const n of list) {
    const raw = [n.t, ...ancestors(n.t)].flatMap((owner) => owner.links ?? []);
    const seen = new Set<string>();
    for (const l of raw) {
      if (!l?.id || !byId.has(l.id)) continue;
      const type = linkTypeOf(l.type);
      const lag = lagOf(l.lag);
      const key = `${l.id}|${type}|${lag}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const preds = leavesOf(l.id).filter((p) => p !== n);
      if (!preds.length) continue;
      n.refs.push({ preds, type, lag, tol: 0, id: l.id, title: byId.get(l.id)!.title || "Untitled task" });
    }
    for (const r of n.refs) for (const p of r.preds) if (!p.succs.includes(n)) p.succs.push(n);
  }
  for (const n of list) n.succs.sort((a, b) => a.id.localeCompare(b.id));

  // Assignments.
  const sortedAssignments = [...input.assignments].sort(
    (a, b) => a.task_id.localeCompare(b.task_id) || a.resource_id.localeCompare(b.resource_id)
  );
  for (const a of sortedAssignments) {
    const n = nodes.get(a.task_id);
    const r = resById.get(a.resource_id);
    if (!n || !r || n.d === 0) continue;
    let units = Number.isFinite(a.units) ? a.units : 1;
    if (units <= 0) continue;
    const pool = pools.get(remap.get(r.id) ?? r.id)!;
    const resCal = r.calendar ?? null;
    const taskCal = n.t.calendar ?? null;
    const own = Boolean(n.t.ownCalendar) && taskCal != null;
    const resIdx = resCal ? indexOf(resCal) : null;
    const taskIdx = n.cal;
    const works =
      resIdx && own
        ? (day: number) => resIdx.isWorking(day) && taskIdx.isWorking(day)
        : resIdx
          ? (day: number) => resIdx.isWorking(day)
          : (day: number) => taskIdx.isWorking(day);
    // The engine's load at the stored dates; a flat assignment is its units every day.
    const spread = spreadAssignment(
      {
        units: a.units,
        work_hours: a.work_hours,
        contour: a.contour,
        days: a.days,
        overtime_hours: a.overtime_hours,
      },
      {
        start: isoOf(n.sDay),
        finish: isoOf(n.fDay),
        segments: n.storedSegments,
        start_time: n.t.start_time ?? null,
        end_time: n.t.end_time ?? null,
      },
      { hoursPerDay: n.t.hoursPerDay ?? null },
      {
        works: (iso) => works(dayNum(iso)),
        hoursOn: assignmentHoursTest({ resource: resCal, task: taskCal, taskOwn: own, hoursPerDay: n.t.hoursPerDay ?? null }),
        timesCalendar: taskCal,
      }
    );
    let profile: number[] | null = null;
    // A part-day task loads only its share of its first and last days:
    // daily buckets with fractional use (clashes inside one day are left).
    const partDay = Boolean(n.t.start_time || n.t.end_time);
    if (!spread.flat || partDay) {
      profile = spread.days
        .filter((d) => !d.offCalendar && works(dayNum(d.date)))
        .map((d) => d.units);
      units = Math.max(0, ...profile);
      if (!(units > 0)) continue;
    }
    n.uses.push({ pool, resource: r, units, profile, works });
  }

  // --- what may not move -----------------------------------------------------
  for (const n of list) {
    const t = n.t;
    const c = (t.constraint_type ?? "").toUpperCase();
    const finished = t.status === "done" || (t.progress ?? 0) >= 100;
    const started =
      t.status === "in_progress" || (t.progress ?? 0) > 0 || validIso(t.actual_start);
    n.fixed = t.date_locked
      ? "date_locked"
      : t.is_time_bar
        ? "time_bar"
        : t.contract_deadline_id
          ? "deadline"
          : c === "MSO"
            ? "MSO"
            : c === "MFO"
              ? "MFO"
              : finished
                ? "finished"
                : started
                  ? "started"
                  : levelPriorityOf(t) >= DO_NOT_LEVEL
                    ? "do_not_level"
                    : null;
  }

  // Loops: whatever a topological sort cannot reach stays where it is.
  const order: Node[] = [];
  {
    const indeg = new Map(list.map((n) => [n, 0]));
    for (const n of list) for (const s of n.succs) indeg.set(s, indeg.get(s)! + 1);
    const queue = list.filter((n) => indeg.get(n) === 0);
    for (let i = 0; i < queue.length; i++) {
      const n = queue[i]!;
      order.push(n);
      for (const s of n.succs) {
        indeg.set(s, indeg.get(s)! - 1);
        if (indeg.get(s) === 0) queue.push(s);
      }
    }
    const reached = new Set(order);
    for (const n of list) {
      if (!reached.has(n)) {
        n.fixed ??= "loop";
        order.push(n);
      }
    }
  }

  for (const n of list) {
    n.levelable =
      !n.fixed && inWindow(n.sDay) && n.uses.some((u) => u.pool.inScope);
  }

  // --- link maths ---------------------------------------------------------
  const spanAt = (n: Node, idx: number): [number, number] => {
    if (idx === n.sIdx) return [n.sDay, n.fDay];
    const s = n.cal.dayAt(idx);
    return [s, n.d >= 1 ? n.cal.dayAt(idx + n.d - 1) : s];
  };
  const refSpan = (r: Ref, current: boolean): [number, number] => {
    let s = Infinity;
    let f = -Infinity;
    for (const p of r.preds) {
      const ps = current && p.placed ? p.pS : p.sDay;
      const pf = current && p.placed ? p.pF : p.fDay;
      s = Math.min(s, ps);
      f = Math.max(f, pf);
    }
    return [s, f];
  };
  /** Earliest start (working index on n's calendar) this link allows. */
  const req = (n: Node, r: Ref, span: [number, number]) => {
    const [ps, pf] = span;
    const C = n.cal;
    switch (r.type) {
      case "SS":
        return C.idx(ps) + r.lag;
      case "FF":
        return C.idx(pf + 1) + r.lag - n.d;
      case "SF":
        return C.idx(ps) + r.lag - n.d;
      default:
        return C.idx(pf + 1) + r.lag;
    }
  };
  for (const n of list) {
    for (const r of n.refs) r.tol = Math.max(0, req(n, r, refSpan(r, false)) - n.sIdx);
  }

  /** Latest start for p so that it finishes by `fDay` / starts by `sDay`. */
  const latestForFinish = (p: Node, fDay: number) =>
    p.d >= 1 ? p.cal.idx(fDay + 1) - p.d : p.cal.idx(fDay + 1) - 1;
  const latestForStart = (p: Node, sDay: number) => p.cal.idx(sDay + 1) - 1;

  /** Backward pass: tighten each predecessor's latest start from its successors'. */
  const backward = (
    field: "ub" | "floatUb",
    why: ((n: Node) => Bound) | null
  ) => {
    for (let i = order.length - 1; i >= 0; i--) {
      const n = order[i]!;
      const U = n[field];
      if (!Number.isFinite(U)) continue;
      for (const r of n.refs) {
        const K =
          U + r.tol - r.lag + (r.type === "FF" || r.type === "SF" ? n.d : 0);
        const limitDay = n.cal.dayAt(K);
        const finishBased = r.type === "FS" || r.type === "FF";
        for (const p of r.preds) {
          const b = finishBased
            ? latestForFinish(p, limitDay - 1)
            : latestForStart(p, limitDay);
          if (b < p[field]) {
            p[field] = b;
            if (why && field === "ub") p.ubWhy = why(n);
          }
        }
      }
    }
  };

  const projectFinish = list.length ? Math.max(...list.map((n) => n.fDay)) : null;

  // Total float: latest start before the finish moves or a deadline is
  // missed (as Project's total slack counts deadlines), so tasks with a
  // tight deadline are placed first.
  if (projectFinish != null) {
    for (const n of list) {
      n.floatUb = latestForFinish(n, projectFinish);
      if (validIso(n.t.deadline)) {
        n.floatUb = Math.min(n.floatUb, latestForFinish(n, dayNum(n.t.deadline)));
      }
    }
    backward("floatUb", null);
  }

  // Latest start levelling may use.
  for (const n of list) {
    const set = (b: number, why: Bound) => {
      if (b < n.ub) {
        n.ub = b;
        n.ubWhy = why;
      }
    };
    if (n.fixed) set(n.sIdx, { kind: "fixed", node: n });
    const c = (n.t.constraint_type ?? "").toUpperCase();
    if (validIso(n.t.constraint_date)) {
      const cd = dayNum(n.t.constraint_date);
      if (c === "SNLT") set(latestForStart(n, cd), { kind: "constraint", node: n, type: "SNLT" });
      if (c === "FNLT") set(latestForFinish(n, cd), { kind: "constraint", node: n, type: "FNLT" });
    }
    if (mode === "within_float" && validIso(n.t.deadline)) {
      set(latestForFinish(n, dayNum(n.t.deadline)), { kind: "deadline", node: n });
    }
    // Its own limits, before protection (a task under way that may only pause).
    n.ownUb = n.fixed ? Infinity : n.ub;
    if (n.fixed) {
      if (validIso(n.t.constraint_date)) {
        const cd = dayNum(n.t.constraint_date);
        if (c === "SNLT") n.ownUb = Math.min(n.ownUb, latestForStart(n, cd));
        if (c === "FNLT") n.ownUb = Math.min(n.ownUb, latestForFinish(n, cd));
      }
      if (mode === "within_float" && validIso(n.t.deadline)) {
        n.ownUb = Math.min(n.ownUb, latestForFinish(n, dayNum(n.t.deadline)));
      }
    }
    if (mode === "within_float" && projectFinish != null) {
      set(latestForFinish(n, projectFinish), { kind: "finish" });
    }
  }
  backward("ub", (n) => n.ubWhy);

  // --- ledgers ------------------------------------------------------------
  const userPools = new Set([...pools.keys()].filter((k) => k.startsWith("user:")));
  const bookings = [...(input.bookings ?? [])]
    .filter((b) => validIso(b.date) && b.units > 0 && userPools.has(`user:${b.user_id}`))
    .sort(
      (a, b) =>
        a.user_id.localeCompare(b.user_id) ||
        a.date.localeCompare(b.date) ||
        a.project.localeCompare(b.project) ||
        a.title.localeCompare(b.title)
    );
  const seedLedger = (): Ledger => {
    const ledger: Ledger = new Map();
    for (const b of bookings) {
      book(ledger, `user:${b.user_id}`, dayNum(b.date), {
        node: null,
        title: b.title,
        project: b.project,
        units: b.units,
      });
    }
    return ledger;
  };
  const bookNode = (ledger: Ledger, n: Node, pieces: Pieces) => {
    for (const u of n.uses) {
      for (const [day, units] of loadsOn(u, pieces)) {
        book(ledger, u.pool.key, day, { node: n, title: n.title, project: null, units });
      }
    }
  };

  /** Where a task works if it starts at working index `idx` (a split task keeps its pauses). */
  const piecesAt = (n: Node, idx: number): Pieces => {
    if (!n.shape) return [spanAt(n, idx)];
    if (idx === n.sIdx && n.storedPieces) return n.storedPieces;
    return n.shape.map(([a, b]) => [n.cal.dayAt(idx + a), n.cal.dayAt(idx + b)] as const);
  };

  const before = seedLedger();
  for (const n of list) bookNode(before, n, piecesAt(n, n.sIdx));

  const ledger = seedLedger();
  /** Place at start `idx`, or in `ranges` (working-index ranges) when levelling splits it. */
  const place = (n: Node, idx: number, ranges?: [number, number][] | null, why?: (Block | null)[]) => {
    n.placed = true;
    if (ranges?.length) {
      n.pRanges = ranges;
      n.pauseWhy = why ?? [];
      n.pPieces = ranges.map(([a, b]) => [n.cal.dayAt(a), n.cal.dayAt(b)] as const);
      n.pIdx = ranges[0]![0];
      n.pS = n.pPieces[0]![0];
      n.pF = n.pPieces[n.pPieces.length - 1]![1];
    } else {
      const [s, f] = spanAt(n, idx);
      n.pIdx = idx;
      n.pS = s;
      n.pF = f;
      n.pPieces = piecesAt(n, idx);
    }
    bookNode(ledger, n, n.pPieces);
  };

  /** First in-scope resource day without room in these pieces, or null. */
  const blockIn = (n: Node, pieces: Pieces): Block | null => {
    for (const u of n.uses) {
      if (!u.pool.inScope) continue;
      const days = ledger.get(u.pool.key);
      for (const [day, units] of loadsOn(u, pieces)) {
        const cell = days?.get(day);
        if (!fits(cell?.units ?? 0, units, u.pool.capAt(day))) {
          return { use: u, day, holder: mainHolder(cell) };
        }
      }
    }
    return null;
  };
  /** First in-scope resource day without room at start `idx`, or null. */
  const blockAt = (n: Node, idx: number): Block | null => blockIn(n, piecesAt(n, idx));

  // --- splitting --------------------------------------------------------------
  const splitOn = Boolean(options.split);
  const minPiece = Math.max(1, Math.trunc(Number(options.minPieceDays ?? LEVEL_SPLIT_MIN_PIECE_DAYS)) || LEVEL_SPLIT_MIN_PIECE_DAYS);
  const maxSplits = Math.max(0, Math.trunc(Number(options.maxSplits ?? LEVEL_SPLIT_MAX_SPLITS)));
  const statusDay = validIso(options.statusDate) ? dayNum(options.statusDate) : null;
  const canSplit = (n: Node) =>
    splitOn && maxSplits >= 1 && !n.shape && !n.t.milestone && n.d >= 2 * minPiece && n.uses.some((u) => u.pool.inScope);

  /**
   * Pieces for `n` from working index `es`: work day by day, pausing where an
   * in-scope resource has no room. Every piece is at least `minPiece` days,
   * at most `maxSplits` pauses, the last work day by `lastIdx`. Days up to
   * `pastIdx` (work before the status date) never pause and the start stays
   * put. Null when no such pieces exist.
   */
  const splitPlan = (
    n: Node,
    es: number,
    lastIdx: number,
    pastIdx: number | null
  ): { ranges: [number, number][]; why: (Block | null)[] } | null => {
    const d = n.d;
    const L = Math.min(minPiece, d);
    const maxPieces = maxSplits + 1;
    const bad = new Set<number>();
    const blockedBy = new Map<number, Block>();
    /** Room for the k-th work day on working index w? */
    const fitsAt = (w: number, k: number): boolean => {
      if (pastIdx != null && w <= pastIdx) return true;
      if (bad.has(w)) return false;
      const day = n.cal.dayAt(w);
      for (const u of n.uses) {
        if (!u.pool.inScope || !u.works(day)) continue;
        const p = u.profile;
        const units = p ? p[Math.min(p.length - 1, Math.floor((k * p.length) / d))]! : u.units;
        const cell = ledger.get(u.pool.key)?.get(day);
        if (!fits(cell?.units ?? 0, units, u.pool.capAt(day))) {
          if (!blockedBy.has(w)) blockedBy.set(w, { use: u, day, holder: mainHolder(cell) });
          return false;
        }
      }
      return true;
    };
    const run = (w: number, k: number, len: number) => {
      for (let i = 0; i < len; i++) if (!fitsAt(w + i, k + i)) return false;
      return true;
    };
    for (let attempt = 0; attempt < 60; attempt++) {
      const ranges: [number, number][] = [];
      let k = 0;
      let w = es;
      let failed = false;
      while (k < d) {
        const last = ranges.length === maxPieces - 1;
        const need = last ? d - k : Math.min(L, d - k);
        // Find where this piece can start.
        let start = w;
        if (ranges.length === 0 && pastIdx != null) {
          if (!run(start, k, need)) {
            failed = true;
            break;
          }
        } else {
          while (start <= lastIdx && !run(start, k, need)) start += 1;
          if (start > lastIdx) {
            failed = true;
            break;
          }
        }
        let end = start;
        let kk = k;
        while (kk < d && fitsAt(end, kk)) {
          end += 1;
          kk += 1;
        }
        end -= 1;
        const prev = ranges[ranges.length - 1];
        if (prev && start === prev[1] + 1) {
          // No pause after all: one piece.
          prev[1] = end;
        } else {
          ranges.push([start, end]);
        }
        k = kk;
        if (k >= d) break;
        // Blocked at end + 1 with work left.
        const left = d - k;
        const piece = ranges[ranges.length - 1]!;
        const pieceLen = piece[1] - piece[0] + 1;
        if (ranges.length >= maxPieces || (pastIdx != null && end + 1 <= pastIdx)) {
          failed = true;
          break;
        }
        if (left < L) {
          // Leave the last piece long enough: end this one sooner.
          const give = L - left;
          if (pieceLen - give < L) {
            failed = true;
            break;
          }
          piece[1] -= give;
          k -= give;
        } else if (pieceLen < L) {
          failed = true;
          break;
        }
        w = piece[1] + 2;
      }
      if (failed) {
        // Try once more from the first day that stopped us, as a later start.
        if (pastIdx != null) return null;
        const firstBad = [...blockedBy.keys()].filter((x) => x >= es).sort((a, b) => a - b)[0];
        if (firstBad == null || firstBad + 1 > lastIdx) return null;
        es = firstBad + 1;
        blockedBy.clear();
        continue;
      }
      const lastRange = ranges[ranges.length - 1]!;
      if (lastRange[1] > lastIdx) return null;
      // Check the exact days (resource days between task days included).
      const pieces = ranges.map(([a, b]) => [n.cal.dayAt(a), n.cal.dayAt(b)] as const);
      const block = blockIn(n, pieces);
      if (block) {
        const w2 = n.cal.idx(block.day);
        if (bad.has(w2) || (pastIdx != null && w2 <= pastIdx)) return null;
        bad.add(w2);
        blockedBy.set(w2, block);
        continue;
      }
      const why = ranges.map((r, i) => {
        if (i === 0) return null;
        const from = ranges[i - 1]![1] + 1;
        for (let x = from; x < r[0]; x++) if (blockedBy.has(x)) return blockedBy.get(x)!;
        return null;
      });
      return { ranges, why };
    }
    return null;
  };

  // 1. What may not move, where it is. A task under way may still pause
  //    after the status date (when levelling may split).
  for (const n of order) {
    if (!n.fixed) continue;
    if (n.fixed === "started" && statusDay != null && canSplit(n) && inWindow(n.sDay) && n.fDay > statusDay) {
      // Only clashes after the status date can be paused around.
      const block = blockIn(n, [[Math.max(n.sDay, statusDay + 1), n.fDay]]);
      if (block) {
        const bound = mode === "within_float" ? Math.min(n.ownUb, n.floatUb) : n.ownUb;
        const lastIdx = Number.isFinite(bound) ? bound + n.d - 1 : n.sIdx + n.d - 1 + LEVEL_HORIZON_DAYS;
        const plan = splitPlan(n, n.sIdx, lastIdx, n.cal.idx(statusDay + 1) - 1);
        if (plan && plan.ranges.length >= 2) {
          n.blockAtEs = block;
          place(n, n.sIdx, plan.ranges, plan.why);
          continue;
        }
      }
    }
    place(n, n.sIdx);
  }

  // 2. The rest, in order, once their predecessors are placed.
  const waiting = new Map<Node, number>();
  for (const n of list) {
    if (n.placed) continue;
    const preds = new Set(n.refs.flatMap((r) => r.preds));
    waiting.set(n, [...preds].filter((p) => !p.placed).length);
  }
  type Ready = { n: Node; es: number; esDay: number; float: number };
  const ready: Ready[] = [];
  const makeReady = (n: Node) => {
    let es = n.sIdx;
    let from: Ref | null = null;
    for (const r of n.refs) {
      const need = req(n, r, refSpan(r, true)) - r.tol;
      if (need > es) {
        es = need;
        from = r;
      }
    }
    n.esFrom = from;
    ready.push({ n, es, esDay: spanAt(n, es)[0], float: n.floatUb - n.sIdx });
  };
  for (const n of list) if (!n.placed && waiting.get(n) === 0) makeReady(n);

  const byPriority = options.order === "priority";
  const precedes = (a: Ready, b: Ready) =>
    (byPriority ? a.n.rank - b.n.rank : 0) ||
    a.esDay - b.esDay ||
    a.float - b.float ||
    a.n.rank - b.n.rank ||
    a.n.id.localeCompare(b.n.id);
  while (ready.length) {
    let best = 0;
    for (let i = 1; i < ready.length; i++) {
      if (precedes(ready[i]!, ready[best]!) < 0) best = i;
    }
    const { n, es } = ready.splice(best, 1)[0]!;
    let at = es;
    let split: { ranges: [number, number][]; why: (Block | null)[] } | null = null;
    if (n.levelable) {
      const block = blockAt(n, es);
      n.blockAtEs = block;
      if (block) {
        const limit = Number.isFinite(n.ub) ? n.ub : es + LEVEL_HORIZON_DAYS;
        let s = es;
        let found: number | null = null;
        let b: Block | null = block;
        while (s <= limit) {
          if (!b) {
            found = s;
            break;
          }
          // Every start up to the clash day still covers it: jump past.
          s = Math.max(s + 1, n.cal.idx(b.day + 1));
          if (s > limit) break;
          b = blockAt(n, s);
        }
        // Pausing instead: only when it finishes sooner than delaying all of it.
        if (canSplit(n)) {
          const plan = splitPlan(n, es, limit + n.d - 1, null);
          if (
            plan &&
            plan.ranges.length >= 2 &&
            (found == null || plan.ranges[plan.ranges.length - 1]![1] < found + n.d - 1)
          ) {
            split = plan;
          }
        }
        if (split) at = split.ranges[0]![0];
        else if (found != null) at = found;
        else n.failed = Number.isFinite(n.ub) && n.ub < es + LEVEL_HORIZON_DAYS ? n.ubWhy : "horizon";
      }
    }
    place(n, at, split?.ranges, split?.why);
    for (const s of n.succs) {
      if (s.placed || !waiting.has(s)) continue;
      const left = waiting.get(s)! - 1;
      waiting.set(s, left);
      if (left === 0) makeReady(s);
    }
  }
  // Defensive: anything left (should not happen after loop detection).
  for (const n of order) if (!n.placed) place(n, n.sIdx);

  // --- moves ---------------------------------------------------------------
  const moves: LevelMove[] = [];
  /** "Crane crew on 'Pour slab L2'" (and the other project when it is elsewhere). */
  const busyOn = (b: Block | null) =>
    b
      ? `${b.use.resource.name} on ${quote(b.holder?.title ?? "another task")}${b.holder?.project ? ` (${b.holder.project})` : ""}`
      : null;
  for (const n of order) {
    if (n.pIdx <= n.sIdx && !n.pRanges) continue;
    const days = Math.max(0, n.pIdx - n.sIdx);
    const finishDays = n.cal.idx(n.pF + 1) - n.cal.idx(n.fDay + 1);
    if (n.pRanges) {
      // Levelling paused this task.
      const segments: LevelSegment[] = n.pPieces.map(([a, b], i) => ({
        start: isoOf(a),
        finish: isoOf(b),
        reason: i === 0 ? null : busyOn(n.pauseWhy[i] ?? null),
        source: i === 0 ? null : "leveling",
      }));
      const pauses = segments.slice(1).map((seg, i) => {
        const prevFinish = dayNum(segments[i]!.finish);
        let first = prevFinish + 1;
        let last = dayNum(seg.start) - 1;
        while (first < last && !n.cal.isWorking(first)) first += 1;
        while (last > first && !n.cal.isWorking(last)) last -= 1;
        return pauseLabel({ start: isoOf(first), finish: isoOf(last), reason: seg.reason ?? null });
      });
      const delayed = days > 0 ? `Starts ${plural(days, "working day")} later. ` : "";
      const finishWords =
        finishDays > 0 ? `. Finishes ${plural(finishDays, "working day")} later` : "";
      const pastDeadlineSplit =
        validIso(n.t.deadline) && n.pF > dayNum(n.t.deadline) && n.fDay <= dayNum(n.t.deadline)
          ? `. Now finishes after its deadline (${dayLabel(n.t.deadline)})`
          : "";
      const first = n.pauseWhy.find((b) => b) ?? n.blockAtEs;
      moves.push({
        taskId: n.id,
        title: n.title,
        from: { start: isoOf(n.sDay), finish: isoOf(n.fDay) },
        to: { start: isoOf(n.pS), finish: isoOf(n.pF) },
        days,
        finishDays,
        cause: "resource",
        resourceId: first ? first.use.resource.id : null,
        resourceName: first ? first.use.resource.name : null,
        blockedById: first?.holder?.node?.id ?? null,
        blockedByTitle: first?.holder?.title ?? null,
        waitsForId: null,
        waitsForTitle: null,
        reason: `${delayed}${pauses.join("; ")}${finishWords}${pastDeadlineSplit}`,
        segments,
        pauses,
      });
      continue;
    }
    const pushed = n.esFrom != null && n.esFrom.preds.some((p) => p.pIdx > p.sIdx);
    const fromLogic = pushed;
    const fromResource = n.blockAtEs != null && !n.failed;
    const cause: LevelMove["cause"] =
      fromLogic && fromResource ? "both" : fromResource ? "resource" : "logic";
    const block = fromResource ? n.blockAtEs : null;
    // No other task in the way: the resource has too few units that day (1.40).
    const short = block && !block.holder ? block.use.pool.capAt(block.day) : null;
    const busy = block
      ? short != null
        ? short <= EPS
          ? `${block.use.resource.name} not available on ${dayLabel(isoOf(block.day))}`
          : `${block.use.resource.name} has ${Math.round(short * 100)}% on ${dayLabel(isoOf(block.day))}`
        : `${block.use.resource.name} busy on ${quote(block.holder?.title ?? "another task")}${
            block.holder?.project ? ` (${block.holder.project})` : ""
          }`
      : null;
    const waits = fromLogic ? `waits for ${quote(n.esFrom!.title)}, which moved` : null;
    const why = [waits, busy].filter(Boolean).join(", and ");
    // allow_finish may slide a task past its deadline; say so.
    const pastDeadline =
      validIso(n.t.deadline) && n.pF > dayNum(n.t.deadline) && n.fDay <= dayNum(n.t.deadline)
        ? `. Now finishes after its deadline (${dayLabel(n.t.deadline)})`
        : "";
    moves.push({
      taskId: n.id,
      title: n.title,
      from: { start: isoOf(n.sDay), finish: isoOf(n.fDay) },
      to: { start: isoOf(n.pS), finish: isoOf(n.pF) },
      days,
      cause,
      resourceId: block ? block.use.resource.id : null,
      resourceName: block ? block.use.resource.name : null,
      blockedById: block?.holder?.node?.id ?? null,
      blockedByTitle: block?.holder?.title ?? null,
      waitsForId: fromLogic ? n.esFrom!.id : null,
      waitsForTitle: fromLogic ? n.esFrom!.title : null,
      reason: `Delayed ${plural(days, "working day")}${why ? `: ${why}` : ""}${pastDeadline}`,
      ...(finishDays !== days ? { finishDays } : {}),
    });
  }
  moves.sort((a, b) => a.from.start.localeCompare(b.from.start) || a.title.localeCompare(b.title) || a.taskId.localeCompare(b.taskId));

  // --- over-booked days left, grouped into conflicts -----------------------
  const scopedPools = [...pools.values()]
    .filter((p) => p.inScope)
    .sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
  /** Days in the levelling dates where this project's work tips the pool over. */
  const overDays = (l: Ledger, pool: Pool) => {
    const out: [number, Cell][] = [];
    for (const [day, cell] of l.get(pool.key) ?? []) {
      if (!inWindow(day) || cell.units <= pool.capAt(day) + EPS) continue;
      if (cell.holders.some((h) => h.node)) out.push([day, cell]);
    }
    return out.sort((a, b) => a[0] - b[0]);
  };

  const failReason = (n: Node, pool: Pool, holder: Holder | null): string => {
    const busy = holder && holder.node !== n
      ? ` ${pool.name} is busy on ${quote(holder.title)}${holder.project ? ` (${holder.project})` : ""}.`
      : "";
    const f = n.failed;
    if (f === "horizon") {
      return `No room for ${quote(n.title)} on ${pool.name} within ${LEVEL_HORIZON_DAYS} working days.${busy}`;
    }
    if (!f || f.kind === "none") return `Could not fit ${quote(n.title)}.${busy}`;
    if (f.kind === "finish") {
      return `Can't fit ${quote(n.title)} without moving the finish date.${busy}`;
    }
    if (f.kind === "fixed") {
      return f.node === n
        ? `${quote(n.title)} ${FIXED_PHRASE[f.node.fixed ?? "date_locked"]}, so it can't move.${busy}`
        : `Can't fit ${quote(n.title)} without moving ${quote(f.node.title)}, which ${FIXED_PHRASE[f.node.fixed ?? "date_locked"]}.${busy}`;
    }
    if (f.kind === "deadline") {
      return f.node === n
        ? `Can't fit ${quote(n.title)} without pushing it past its deadline (${dayLabel(f.node.t.deadline!)}).${busy}`
        : `Can't fit ${quote(n.title)} without pushing ${quote(f.node.title)} past its deadline (${dayLabel(f.node.t.deadline!)}).${busy}`;
    }
    const label = f.type === "SNLT" ? "start no later than" : "finish no later than";
    return f.node === n
      ? `Can't fit ${quote(n.title)} without breaking its "${label}" date.${busy}`
      : `Can't fit ${quote(n.title)} without breaking the "${label}" date on ${quote(f.node.title)}.${busy}`;
  };

  const stuckWhy = (n: Node): string => {
    if (n.fixed) return FIXED_PHRASE[n.fixed];
    if (!inWindow(n.sDay)) return "starts outside the levelling dates";
    if (!n.uses.some((u) => u.pool.inScope)) return "uses no resource being levelled";
    return "could not move";
  };

  const conflicts: LevelConflict[] = [];
  const summaries: LevelResourceSummary[] = [];
  for (const pool of scopedPools) {
    const beforeDays = overDays(before, pool);
    const afterDays = overDays(ledger, pool);
    if (beforeDays.length || afterDays.length) {
      summaries.push({
        resourceId: pool.resourceIds[0]!,
        name: pool.name,
        before: beforeDays.length,
        after: afterDays.length,
      });
    }
    const groups = new Map<string, { nodes: Node[]; cells: [number, Cell][] }>();
    for (const [day, cell] of afterDays) {
      const mine = [...new Set(cell.holders.map((h) => h.node).filter((x): x is Node => x != null))].sort(
        (a, b) => a.id.localeCompare(b.id)
      );
      const key = mine.map((x) => x.id).join("|");
      const g = groups.get(key) ?? { nodes: mine, cells: [] };
      g.cells.push([day, cell]);
      groups.set(key, g);
    }
    for (const g of groups.values()) {
      const days = g.cells.map(([d]) => d);
      const first = Math.min(...days);
      const last = Math.max(...days);
      const cell = g.cells[0]![1];
      const failedNode = g.nodes.find((x) => x.failed);
      const aloneNode =
        cell.holders.length === 1 && cell.holders[0]!.node ? cell.holders[0]!.node : null;
      let lead: Node;
      let reason: string;
      if (aloneNode && g.cells.every(([, c]) => c.holders.length === 1)) {
        lead = aloneNode;
        const u = aloneNode.uses.find((x) => x.pool === pool)!;
        const has = pool.capAt(first);
        reason =
          has > EPS
            ? `${quote(aloneNode.title)} alone needs ${Math.round(u.units * 100)}% of ${pool.name}, which has ${Math.round(has * 100)}%.`
            : `${pool.name} is not available on ${isoOf(first)}, which ${quote(aloneNode.title)} needs.`;
      } else if (failedNode) {
        lead = failedNode;
        const other = mainHolder({
          units: 0,
          holders: cell.holders.filter((h) => h.node !== failedNode),
        });
        reason = failReason(failedNode, pool, other);
      } else {
        lead = g.nodes[0]!;
        const external = cell.holders.find((h) => !h.node);
        const parts = g.nodes.map((x) => `${quote(x.title)} ${stuckWhy(x)}`);
        if (external) parts.push(`${pool.name} is booked on ${quote(external.title)} (${external.project})`);
        reason = `${pool.name} is over-booked and nothing here can move: ${parts.join("; ")}.`;
      }
      conflicts.push({
        taskId: lead.id,
        title: lead.title,
        resourceId: pool.resourceIds[0]!,
        resourceName: pool.name,
        first: isoOf(first),
        last: isoOf(last),
        days: days.length,
        reason,
      });
    }
  }
  conflicts.sort((a, b) => a.first.localeCompare(b.first) || a.resourceName.localeCompare(b.resourceName) || (a.taskId ?? "").localeCompare(b.taskId ?? ""));

  // --- protected tasks that use a resource being levelled -------------------
  const protectedList: LevelProtected[] = list
    .filter(
      (n) =>
        n.fixed &&
        n.fixed !== "finished" &&
        !n.pRanges &&
        n.uses.some((u) => u.pool.inScope) &&
        inWindow(n.sDay)
    )
    .map((n) => ({ taskId: n.id, title: n.title, why: FIXED_LABEL[n.fixed!] }))
    .sort((a, b) => a.title.localeCompare(b.title) || a.taskId.localeCompare(b.taskId));

  // --- finish date ------------------------------------------------------------
  const after = list.length ? Math.max(...list.map((n) => n.pF)) : null;
  const projCal = indexOf(input.projectCalendar);
  const finishDays =
    projectFinish != null && after != null && after !== projectFinish
      ? projCal.idx(after + 1) - projCal.idx(projectFinish + 1)
      : 0;

  return {
    mode,
    moves,
    conflicts,
    protected: protectedList,
    finish: {
      before: projectFinish != null ? isoOf(projectFinish) : null,
      after: after != null ? isoOf(after) : null,
      days: finishDays,
    },
    resources: summaries,
  };
}

/** "Finish 19 Mar → 26 Mar (5 working days later)" style headline pieces. */
export function finishChangeLabel(days: number): string {
  if (days === 0) return "Finish date unchanged";
  return days > 0
    ? `Finish ${plural(days, "working day")} later`
    : `Finish ${plural(-days, "working day")} earlier`;
}
