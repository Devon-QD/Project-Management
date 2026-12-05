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
 * - A task under way keeps its start (its actual start when one is set).
 *   Only its remaining work is scheduled: from the status date when it is
 *   behind, so its finish can move later, never earlier than planned.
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
 *   and constraints.
 * - A milestone takes no days. It sits at the start of its date when a start
 *   (or the project start) places it, and at the end of it when a finish
 *   places it (an FS link from a task finishing that day). A milestone that
 *   is not automatic is read as the end of its day.
 */
import { cpmDurationDays, type CpmLink } from "@/lib/schedule/cpm";
import {
  countWorkingDays,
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
};

export type AutoScheduleInput = {
  tasks: readonly AutoTask[];
  /** Where an automatic task with nothing driving it starts. */
  projectStart?: string | null;
  /** The project calendar: the finish change is counted on it. */
  projectCalendar?: WorkCalendar | null;
  /** Today: a task under way schedules its remaining work from here. */
  statusDate?: string | null;
  /** Schedule these tasks as automatic (the Switch to automatic preview). */
  asAuto?: ReadonlySet<string> | null;
  /**
   * Working days to use instead of the stored span (a calendar change keeps
   * the task's duration, as in Project).
   */
  durations?: Readonly<Record<string, number>> | null;
  /**
   * Hold automatic tasks at these starts (what-if Apply, levelling Apply).
   * The result says what keeps each there: a Start No Earlier Than date
   * (`as: "snet"`, which replaces the constraint and clears any levelling
   * delay) or a levelling delay (`as: "delay"`).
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
      /** The predecessor's date that binds (its start or finish). */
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

export type AutoMove = {
  taskId: string;
  title: string;
  from: { start: string | null; finish: string | null };
  to: { start: string; finish: string };
  /** Working days the start moved on the task's calendar (+ later, − earlier). */
  startDays: number;
  finishDays: number;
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
  dates: Record<string, { start: string; finish: string }>;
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

const DAY_MS = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function validIso(v: string | null | undefined): v is string {
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) && Number.isFinite(Date.parse(`${v.slice(0, 10)}T00:00:00Z`));
}

function iso(v: string): string {
  return v.slice(0, 10);
}

function nextDay(d: string, step = 1): string {
  const t = Date.parse(`${d.slice(0, 10)}T00:00:00Z`) + step * DAY_MS;
  return new Date(t).toISOString().slice(0, 10);
}

/** "Thu 10 Dec 2026" (no locale or time zone involved). */
export function autoDayLabel(d: string): string {
  const [y, m, day] = d.slice(0, 10).split("-").map(Number);
  const wd = new Date(`${d.slice(0, 10)}T12:00:00Z`).getUTCDay();
  return `${WEEKDAYS[wd]} ${day} ${MONTHS[(m ?? 1) - 1]} ${y}`;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const quote = (s: string) => `'${s}'`;

function linkTypeOf(raw: string | null | undefined): LinkType {
  const t = (raw ?? "FS").toUpperCase();
  return t === "SS" || t === "FF" || t === "SF" ? t : "FS";
}

function lagOf(raw: number | null | undefined): number {
  return typeof raw === "number" && Number.isFinite(raw) ? Math.trunc(raw) : 0;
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

/** "+2 days lag" / "3 days lead" after a link, or "". */
function lagWords(lag: number) {
  if (!lag) return "";
  return lag > 0 ? ` (+${plural(lag, "day")} lag)` : ` (${plural(-lag, "day")} lead)`;
}

function driverWords(d: AutoDriver): string {
  switch (d.kind) {
    case "link": {
      const now = d.moved ? "now " : "";
      if (d.milestone) return `${quote(d.title)} is ${now}on ${autoDayLabel(d.date)}${lagWords(d.lag)}`;
      const verb = d.type === "FS" || d.type === "FF" ? "finishes" : "starts";
      return `${quote(d.title)} ${now}${verb} ${autoDayLabel(d.date)}${lagWords(d.lag)}`;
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
      return `${plural(d.days, "working day")} of work left from the status date, ${autoDayLabel(d.date)}`;
    case "alap":
      return d.title
        ? `as late as possible: ${quote(d.title)} starts ${autoDayLabel(d.date)}`
        : `as late as possible before the project finish, ${autoDayLabel(d.date)}`;
    case "deadline":
      return `as late as possible, by its deadline ${autoDayLabel(d.date)}`;
    case "duration":
      return `it takes ${plural(d.days, "working day")} on its calendar`;
    case "hold":
      return `held at ${autoDayLabel(d.date)}`;
  }
}

function moveReason(m: Omit<AutoMove, "reason">): string {
  const dir = (n: number) => `${plural(Math.abs(n), "working day")} ${n > 0 ? "later" : "earlier"}`;
  const delay = m.delay > 0 ? `; levelling delay ${plural(m.delay, "working day")}` : "";
  const why = `${driverWords(m.driver)}${delay}`;
  if (m.startDays !== 0) return `Moved ${dir(m.startDays)}: ${why}`;
  if (m.finishDays !== 0) return `Finish moved ${dir(m.finishDays)}: ${why}`;
  // Same working days, different dates (a stored date on a day off).
  return `Moved to working days: ${why}`;
}

// ------------------------------------------------------------------ engine

type Pos = {
  start: string;
  finish: string;
  /** Boundaries as "the start of this date": a task's start, the day after its finish. */
  sBound: string;
  fBound: string;
};

type Node = {
  t: AutoTask;
  index: number;
  cal: WorkCalendar | null;
  axis: WorkingDayAxis;
  /** Working days (0 for a milestone). */
  d: number;
  milestone: boolean;
  auto: boolean;
  fixed: "manual" | "locked" | "finished" | "inactive" | "loop" | null;
  started: boolean;
  refs: { preds: Node[]; type: LinkType; lag: number; ownerId: string; ownerTitle: string; summary: boolean }[];
  succs: Node[];
  pos: Pos | null;
  driver: AutoDriver | null;
  delay: number;
  /** Start offset (own axis) before ALAP and delay, for holds. */
};

function stored(n: Node): Pos {
  const start = iso(n.t.start!);
  const finish = validIso(n.t.finish) && n.t.finish! >= start ? iso(n.t.finish!) : start;
  if (n.milestone) {
    // A fixed milestone sits at the end of its day.
    const b = nextDay(finish);
    return { start: finish, finish, sBound: b, fBound: b };
  }
  return { start, finish, sBound: start, fBound: nextDay(finish) };
}

function placeAt(n: Node, s: number, finishSide: boolean): Pos {
  if (n.milestone) {
    if (finishSide) {
      const day = n.axis.at(s - 1);
      const b = nextDay(day);
      return { start: day, finish: day, sBound: b, fBound: b };
    }
    const day = n.axis.at(s);
    return { start: day, finish: day, sBound: day, fBound: day };
  }
  const start = n.axis.at(s);
  const finish = n.axis.at(s + n.d - 1);
  return { start, finish, sBound: start, fBound: nextDay(finish) };
}

type Run = {
  list: Node[];
  loops: AutoLoop[];
  skipped: AutoScheduleResult["skipped"];
  holds: Record<string, AutoHold>;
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
    dates[n.t.id] = { start: n.pos.start, finish: n.pos.finish };
    if (n.fixed) continue;
    const was = stored(n);
    if (n.pos.start === was.start && n.pos.finish === was.finish) continue;
    const startDays = workingDaysBetween(was.start, n.pos.start, n.cal);
    const finishDays = workingDaysBetween(was.finish, n.pos.finish, n.cal);
    const base = {
      taskId: n.t.id,
      title: n.t.title,
      from: { start: validIso(n.t.start) ? iso(n.t.start!) : null, finish: validIso(n.t.finish) ? iso(n.t.finish!) : null },
      to: { start: n.pos.start, finish: n.pos.finish },
      startDays,
      finishDays,
      // Same start, new finish: only the working days explain it.
      driver:
        !n.started && n.pos.start === was.start
          ? { kind: "duration" as const, days: n.d }
          : (n.driver ?? { kind: "duration" as const, days: n.d }),
      delay: n.pos.start === was.start ? 0 : n.delay,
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

function run(input: AutoScheduleInput): Run {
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
    const d = milestone
      ? 0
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
      d,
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
        const lag = lagOf(l.lag);
        const key = `${l.id}|${type}|${lag}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const preds = leavesOf(l.id).filter((p) => p !== n && !inactive(p.t));
        if (!preds.length) continue;
        n.refs.push({
          preds,
          type,
          lag,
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
  const holds: Record<string, AutoHold> = {};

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
        const ps = n.axis.index(pos.sBound);
        const pf = n.axis.index(pos.fBound);
        if (ps < pS) {
          pS = ps;
          sDate = pos.start;
        }
        if (pf > pF) {
          pF = pf;
          fDate = pos.finish;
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
              ? pF + r.lag - n.d
              : pS + r.lag - n.d;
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
    if (n.started) {
      // Under way: the start is history; only the work left is scheduled.
      const s0 = validIso(t.actual_start) ? iso(t.actual_start!) : iso(t.start!);
      const sIdx = n.axis.index(s0);
      const startDay = n.axis.at(sIdx);
      let fx = sIdx + Math.max(1, n.d);
      let driver: AutoDriver =
        startDay !== iso(t.start!) ? { kind: "actual_start", date: startDay } : { kind: "duration", days: Math.max(1, n.d) };
      const left = Math.max(1, Math.ceil(Math.max(1, n.d) * (1 - Math.min(99, Math.max(0, t.progress ?? 0)) / 100) - 1e-9));
      if (statusDate) {
        const resume = Math.max(n.axis.index(statusDate), sIdx + Math.max(1, n.d) - left);
        if (resume + left > fx) {
          fx = resume + left;
          driver = { kind: "remaining", date: n.axis.at(n.axis.index(statusDate)), days: left };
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
      n.pos = { start: startDay, finish, sBound: startDay, fBound: nextDay(finish) };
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
      else if (ctype === "FNET") s = Math.max(s, off - n.d);
      else if (ctype === "MFO") s = off - n.d;
      else if (ctype === "SNLT") s = Math.min(s, off);
      else if (ctype === "FNLT") s = Math.min(s, off - n.d);
      if (s !== before || ctype === "MSO" || ctype === "MFO") {
        driver = { kind: "constraint", type: ctype, date: cdate };
        finishSide = FINISH_CONSTRAINTS.has(ctype);
      }
    }

    let delay = 0;
    if (hold) {
      const target = n.axis.index(iso(hold));
      if (holdAs === "delay") {
        delay = Math.max(0, target - s);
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
      delay = Math.max(0, Math.round(t.leveling_delay ?? 0));
    }
    if (delay > 0) {
      s += delay;
      finishSide = false;
    }
    n.delay = delay;
    n.pos = placeAt(n, s, finishSide);
    n.driver = driver;
    const was = stored(n);
    if (n.pos.start !== was.start || n.pos.finish !== was.finish) movedIds.add(t.id);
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
        const qs = n.axis.index(q.pos.sBound);
        const qf = n.axis.index(q.pos.fBound);
        const cap =
          r.type === "FS"
            ? qs - r.lag
            : r.type === "SS"
              ? qs - r.lag + n.d
              : r.type === "FF"
                ? qf - r.lag
                : qf - r.lag + n.d;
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
    const early = n.milestone
      ? n.axis.index(n.pos.sBound)
      : n.axis.index(n.pos.start);
    const late = lf - n.d;
    if (late <= early) continue;
    n.pos = placeAt(n, late, n.milestone);
    n.driver = driver;
    const was = stored(n);
    if (n.pos.start !== was.start || n.pos.finish !== was.finish) movedIds.add(t.id);
  }

  return { list, loops, skipped, holds };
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
  /** Working days the task is too early by (on its calendar). */
  days: number;
  /** "Starts 2 days before 'Pour slab L2' finishes". */
  text: string;
};

export type LinkFix = {
  /** Earliest dates every link allows (the task keeps its working days). */
  start: string;
  finish: string;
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
  const { list } = run(input);
  const out: Record<string, LinkFix> = {};
  for (const n of list) {
    const t = n.t;
    if (!n.pos || finished(t) || inactive(t) || t.date_locked || underWay(t)) continue;
    // Automatic tasks follow their links unless a constraint holds them.
    if (!n.fixed && n.driver?.kind !== "constraint") continue;
    const s = n.milestone ? n.axis.index(n.pos.sBound) : n.axis.index(n.pos.start);
    let need = -Infinity;
    const warnings: LinkWarning[] = [];
    for (const r of n.refs) {
      let pS = Infinity;
      let pF = -Infinity;
      for (const p of r.preds) {
        pS = Math.min(pS, n.axis.index(p.pos!.sBound));
        pF = Math.max(pF, n.axis.index(p.pos!.fBound));
      }
      const req =
        r.type === "FS"
          ? pF + r.lag
          : r.type === "SS"
            ? pS + r.lag
            : r.type === "FF"
              ? pF + r.lag - n.d
              : pS + r.lag - n.d;
      need = Math.max(need, req);
      const short = req - s;
      if (short <= 0) continue;
      const name = quote(r.ownerTitle);
      const k = plural(short, "day");
      const natural =
        r.type === "FS"
          ? `Starts ${k} before ${name} finishes`
          : r.type === "SS"
            ? `Starts ${k} before ${name} starts`
            : r.type === "FF"
              ? `Finishes ${k} before ${name} finishes`
              : `Finishes ${k} before ${name} starts`;
      warnings.push({
        taskId: t.id,
        predId: r.ownerId,
        predTitle: r.ownerTitle,
        type: r.type,
        lag: r.lag,
        days: short,
        text: `${natural}${lagWords(r.lag)}`,
      });
    }
    if (!warnings.length || !Number.isFinite(need)) continue;
    const fix = placeAt(n, need, false);
    out[t.id] = {
      start: fix.start,
      finish: fix.finish,
      warnings,
      fixable: n.fixed === "manual",
    };
  }
  return out;
}
