/**
 * "Recover the finish": plan overtime to bring the project finish back by
 * a number of working days.
 *
 * Pure (no I/O, no stores), so it is unit-tested and the server runs the
 * same plan it previews. Microsoft Project has no such helper; planners
 * "crash" the critical path by hand.
 *
 * ## How it works
 *
 * 1. The Gantt's critical path on the tasks as stored
 *    (recover-network.ts, 1.57). Deadlines and "must" dates are left out, so
 *    "critical" means "drives the finish".
 * 2. Every critical task that can take overtime is priced for one working
 *    day shorter: the overtime its longest assignments need so their
 *    regular hours fit one day fewer (effort.ts `overtimeDuration`), costed
 *    by the cost-loading engine at the overtime rate in force each day (or
 *    1.5 × the standard rate). The cheapest goes first.
 * 3. CPM again. Repeat until the finish is back by the days asked, or no
 *    critical task can take more.
 * 4. Steps that turned out not to bring the finish back (a parallel path
 *    stayed critical) are undone, most expensive first.
 *
 * Tasks after a shortened one move earlier with it, so a gap someone left
 * before a task stays. That gap is float for the task before it, so that
 * task is not critical and gets no overtime, as on the Gantt.
 *
 * ## Limits ("within the caps")
 *
 * - A resource's `max_overtime_week`, counting all its planned overtime.
 * - At most `maxOvertimePerDay` hours a day for each 100% of units
 *   (default 4: a 12-hour day).
 * - Only tasks that have not started (status date or later), are not
 *   locked, finished or cancelled, have no "must finish on" date, take
 *   their duration from hours rather than a quantity, and have a person or
 *   crew on them.
 */
import { formatMoney } from "@/lib/format";
import type { Contour } from "@/lib/schedule/contours";
import { costLoad, type CostRate } from "@/lib/schedule/cost-loading";
import { cpmDurationDays } from "@/lib/schedule/cpm";
import { recoverNetwork, type NetworkPlace } from "@/lib/schedule/recover-network";
import {
  DEFAULT_HOURS_PER_DAY,
  effortClock,
  finishFromDuration,
  overtimeDuration,
  overtimeToFit,
  regularDaysNeeded,
  workingDurationDays,
} from "@/lib/schedule/effort";
import {
  addWork,
  finishForWorkDays,
  normalizeSegments,
  segmentDayTest,
  shiftSegments,
  type TaskSegment,
} from "@/lib/schedule/segments";
import { assignmentDayTest, spreadAssignment, type DayHours } from "@/lib/schedule/timephased";
import { BUILT_IN_CALENDAR, type WorkCalendar } from "@/lib/working-days";

/** Overtime a day for each 100% of units, unless the caller says otherwise. */
export const RECOVER_MAX_OVERTIME_PER_DAY = 4;
/** Most working days one run may ask for. */
export const RECOVER_MAX_DAYS = 120;

export type RecoverTask = {
  id: string;
  title: string;
  start: string | null;
  /** Inclusive last day. */
  finish: string | null;
  parent_id?: string | null;
  /** The task's calendar (its own, else the project's). Null = Mon–Fri less T&T holidays. */
  calendar?: WorkCalendar | null;
  /** True when `calendar` is the task's own (the resource-day rule). */
  ownCalendar?: boolean;
  /** Hours per day on the task's calendar (8 when unset). */
  hoursPerDay?: number | null;
  /** Predecessors; lag in working days. */
  links?: { id: string; type?: string | null; lag?: number | null }[];
  constraint_type?: string | null;
  constraint_date?: string | null;
  status?: string | null;
  progress?: number | null;
  actual_start?: string | null;
  actual_finish?: string | null;
  /** "auto" = links place it; anything else sits on its own dates, as on the Gantt. */
  schedule_mode?: string | null;
  /** Out of the schedule (Project's Active = No). */
  inactive?: boolean | null;
  milestone?: boolean | null;
  date_locked?: boolean | null;
  /** The duration follows a quantity and production rate (effort.ts): overtime can't shorten it. */
  quantityDriven?: boolean | null;
  /** A split task's pieces. */
  segments?: readonly TaskSegment[] | null;
  /**
   * Part-day dates (release I): start and finish times. A task that moves
   * or shortens keeps them (moves are whole working days).
   */
  start_time?: string | null;
  end_time?: string | null;
};

export type RecoverResource = {
  id: string;
  name: string;
  /** Only work resources take overtime (null reads as work). */
  type?: string | null;
  standard_rate?: number | null;
  cost_per_use?: number | null;
  /** Most planned overtime hours a week. Null = no cap. */
  max_overtime_week?: number | null;
  /** The resource's own calendar. */
  calendar?: WorkCalendar | null;
};

export type RecoverAssignment = {
  id: string;
  task_id: string;
  resource_id: string;
  units: number;
  work_hours?: number | null;
  contour?: Contour | string | null;
  days?: readonly DayHours[] | null;
  overtime_hours?: number | null;
  /** The resource's rate table, A to E (1.40); null = A. */
  rate_table?: string | null;
};

export type RecoverOptions = {
  /** Working days to bring the finish back. */
  days: number;
  /** Work before this date (YYYY-MM-DD) is under way: tasks starting earlier are not touched. */
  statusDate: string;
  /** Overtime a day for each 100% of units (default 4). */
  maxOvertimePerDay?: number | null;
};

export type RecoverOvertime = {
  assignmentId: string;
  resourceId: string;
  resourceName: string;
  /** Overtime hours planned now. */
  before: number;
  /** Overtime hours once the plan is applied. */
  after: number;
  /**
   * The assignment's hours, to save with the overtime when it has none
   * stored (they were "duration × hours a day × units", and the duration
   * is about to change). Null = its hours are saved already.
   */
  workHours: number | null;
};

export type RecoverChange = {
  taskId: string;
  title: string;
  /** Working days shorter. */
  shorterBy: number;
  from: { start: string | null; finish: string | null };
  to: { start: string; finish: string };
  overtime: RecoverOvertime[];
  /** Added overtime hours on this task. */
  addedHours: number;
  /** TT$ added to the task's cost. */
  addedCost: number;
  /** One line for the audit log and the date history. */
  reason: string;
};

export type RecoverMove = {
  taskId: string;
  title: string;
  from: { start: string | null; finish: string | null };
  to: { start: string; finish: string };
  /** Given overtime (in `changes`), or moved earlier because a task before it finishes sooner. */
  kind: "overtime" | "follows";
  reason: string;
};

export type RecoverResult = {
  asked: number;
  /** Working days the finish comes back. */
  gained: number;
  finish: { before: string | null; after: string | null };
  /** Tasks given overtime, cheapest first. */
  changes: RecoverChange[];
  /** Every task whose dates change (what the what-if draft holds). */
  moves: RecoverMove[];
  addedCost: number;
  addedHours: number;
  /** Critical tasks that could not take (more) overtime, and why. */
  blocked: { taskId: string; title: string; reason: string }[];
  /** In plain words, when fewer days came back than asked. */
  shortfall: string | null;
};

const EPS = 1e-6;
const MAX_STEPS = 2000;

function positive(n: number | null | undefined): number {
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
/** Up to the next hundredth, so rounding never leaves an hour too many regular. */
const ceil2 = (n: number) => Math.ceil(n * 100 - 1e-6) / 100;
const fmtH = (n: number) => String(Math.round(n * 10) / 10);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const day10 = (v: string | null | undefined) => (v && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);

/** Monday of the week `iso` falls in. */
function mondayIso(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  const dow = d.getUTCDay();
  d.setUTCDate(d.getUTCDate() + (dow === 0 ? -6 : 1 - dow));
  return d.toISOString().slice(0, 10);
}

type Assign = {
  /** A copy, with empty hours worked out at the stored dates. */
  a: RecoverAssignment;
  res: RecoverResource;
  rates: CostRate[];
  ot0: number;
  ot: number;
  /** The row has no hours stored. */
  workWasEmpty: boolean;
};

type Node = {
  t: RecoverTask;
  works: (iso: string) => boolean;
  hpd: number;
  start0: string;
  finish0: string;
  /** CPM duration (working days, first start to last finish). */
  span0: number;
  /** Effort duration (working days of work). */
  work0: number;
  segs: TaskSegment[] | null;
  /** The task's day hours when its calendar holds working times (release H): short days count their own hours. */
  clock: ReturnType<typeof effortClock>;
  assigns: Assign[];
  /** Null = may take overtime; else why not. */
  barred: string | null;
  shorter: number;
};

type Step = { node: Node; cost: number; prev: Map<string, number> };

type Dates = { start: string; finish: string; segments: TaskSegment[] | null };

/** Plan the overtime. See the file comment. */
export function planRecovery(input: {
  tasks: readonly RecoverTask[];
  resources: readonly RecoverResource[];
  assignments: readonly RecoverAssignment[];
  rates?: readonly CostRate[];
  options: RecoverOptions;
}): RecoverResult {
  const asked = Math.max(0, Math.min(RECOVER_MAX_DAYS, Math.floor(positive(input.options.days))));
  const perDay = input.options.maxOvertimePerDay != null && input.options.maxOvertimePerDay >= 0
    ? input.options.maxOvertimePerDay
    : RECOVER_MAX_OVERTIME_PER_DAY;
  const status = input.options.statusDate.slice(0, 10);
  const resById = new Map(input.resources.map((r) => [r.id, r]));
  const ratesBy = new Map<string, CostRate[]>();
  for (const r of input.rates ?? []) {
    const list = ratesBy.get(r.resource_id) ?? [];
    list.push(r);
    ratesBy.set(r.resource_id, list);
  }
  const parents = new Set(input.tasks.map((t) => t.parent_id).filter((p): p is string => Boolean(p)));

  /** Cancelled, N/A and inactive tasks drive nothing. */
  const out = (t: RecoverTask) => t.status === "cancelled" || t.status === "na" || t.inactive === true;

  // --- nodes: dated leaf tasks ---------------------------------------------
  const nodes = new Map<string, Node>();
  for (const t of input.tasks) {
    if (parents.has(t.id)) continue;
    if (out(t)) continue;
    const start = day10(t.start) ?? day10(t.finish);
    const finish = day10(t.finish) ?? start;
    if (!start || !finish) continue;
    const cal = t.calendar ?? null;
    const works = segmentDayTest(cal);
    const segs = t.segments?.length ? normalizeSegments(t.segments, works) : [];
    nodes.set(t.id, {
      t,
      works,
      hpd: positive(t.hoursPerDay) || DEFAULT_HOURS_PER_DAY,
      start0: start,
      finish0: finish < start ? start : finish,
      span0: t.milestone ? 0 : cpmDurationDays(start, finish, cal ?? BUILT_IN_CALENDAR),
      work0: workingDurationDays(start, finish, cal, segs.length ? segs : null),
      segs: segs.length ? segs : null,
      clock: effortClock(start, cal, segs.length ? segs : null),
      assigns: [],
      barred: null,
      shorter: 0,
    });
  }
  for (const a of input.assignments) {
    const n = nodes.get(a.task_id);
    const res = resById.get(a.resource_id);
    if (!n || !res || (res.type && res.type !== "work")) continue;
    if (!(positive(a.units) > 0)) continue;
    const ot = positive(a.overtime_hours);
    const workWasEmpty = a.work_hours == null || !Number.isFinite(a.work_hours);
    n.assigns.push({ a: { ...a }, res, rates: ratesBy.get(res.id) ?? [], ot0: ot, ot, workWasEmpty });
  }

  // --- the critical path ------------------------------------------------------
  const live = input.tasks.filter((t) => !out(t));
  const network = recoverNetwork(
    live.map((t) => {
      const start = day10(t.start);
      const finish = day10(t.finish);
      const done = t.status === "done" || positive(t.progress) >= 100 || Boolean(day10(t.actual_finish));
      return {
        id: t.id,
        parent: t.parent_id ?? null,
        start,
        finish,
        milestone: Boolean(t.milestone) && (!start || !finish || start === finish),
        calendar: t.calendar ?? null,
        hoursPerDay: t.hoursPerDay ?? null,
        links: (t.links ?? []).map((l) => ({ id: l.id, type: linkType(l.type), lag: l.lag ?? 0 })),
        constraint_type: t.constraint_type ? t.constraint_type.toUpperCase() : null,
        constraint_date: t.constraint_date ?? null,
        started: positive(t.progress) > 0 || Boolean(day10(t.actual_start)),
        done,
        manual: t.schedule_mode !== "auto",
      };
    })
  );
  const runCpm = () =>
    network((id) => {
      const n = nodes.get(id);
      return n?.shorter ? spanOf(n) : null;
    });
  // Offsets on different calendars don't compare: count to the last date
  // instead, in working days of the task that finishes last.
  const mixed = new Set([...nodes.values()].map((n) => n.t.calendar ?? null)).size > 1;
  const origin = [...nodes.values()].map((n) => n.start0).sort()[0] ?? null;
  const last = [...nodes.values()].reduce<Node | null>((m, n) => (!m || n.finish0 > m.finish0 ? n : m), null);
  const endOf = (at: Map<string, NetworkPlace>) => {
    if (!mixed) return Math.max(0, ...[...at.values()].map((r) => r.ef));
    const end = maxDate([...nodes.values()].map((n) => datesOf(n, n.shorter, at.get(n.t.id)?.shift ?? 0).finish));
    return origin && end ? cpmDurationDays(origin, end, last?.t.calendar ?? BUILT_IN_CALENDAR) : 0;
  };
  const cpm0 = runCpm();
  let cpm = cpm0;

  /** Working days the task's start moved (negative = earlier). */
  const deltaOf = (n: Node) => cpm.get(n.t.id)?.shift ?? 0;

  /** The task's dates with `shorter` working days off and the current knock-on shift. */
  const datesOf = (n: Node, shorter = n.shorter, delta = deltaOf(n)): Dates => {
    const segs = n.segs ? (delta ? shiftSegments(n.segs, delta, n.works) : n.segs) : null;
    const start = segs ? segs[0]!.start : delta ? addWork(n.start0, delta, n.works) : n.start0;
    let finish: string;
    if (!shorter) {
      finish = segs ? segs[segs.length - 1]!.finish : delta ? addWork(n.finish0, delta, n.works) : n.finish0;
    } else {
      const days = Math.max(1, n.work0 - shorter);
      finish = (segs ? finishForWorkDays(segs, days, n.works) : null) ?? finishFromDuration(start, days, n.t.calendar ?? null);
    }
    return { start, finish, segments: segs };
  };

  /** CPM duration: working days from first start to last finish, shortened. */
  function spanOf(n: Node): number {
    if (!n.shorter) return Math.max(1, n.span0);
    const d = datesOf(n, n.shorter, 0);
    return Math.max(1, cpmDurationDays(d.start, d.finish, n.t.calendar ?? BUILT_IN_CALENDAR));
  }

  const spreadOf = (n: Node, x: Assign, ot: number, d: Dates) =>
    spreadAssignment(
      { units: x.a.units, work_hours: x.a.work_hours, contour: x.a.contour, days: x.a.days, overtime_hours: ot },
      {
        start: d.start,
        finish: d.finish,
        segments: d.segments,
        start_time: n.t.start_time ?? null,
        end_time: n.t.end_time ?? null,
      },
      { task: n.t.calendar ?? null, taskOwn: Boolean(n.t.ownCalendar), resource: x.res.calendar ?? null, hoursPerDay: n.hpd },
      { works: assignmentDayTest({ task: n.t.calendar ?? null, taskOwn: Boolean(n.t.ownCalendar), resource: x.res.calendar ?? null }) }
    );

  const costOf = (n: Node, ots: (x: Assign) => number, d: Dates): number =>
    costLoad({
      tasks: [{ id: n.t.id, start_date: d.start, end_date: d.finish, segments: d.segments }],
      resources: n.assigns.map((x) => ({
        id: x.res.id,
        type: "work" as const,
        standard_rate: x.res.standard_rate ?? null,
        calendar_id: x.res.calendar ? x.res.id : null,
      })),
      assignments: n.assigns.map((x) => ({
        task_id: n.t.id,
        resource_id: x.res.id,
        units: x.a.units,
        work_hours: x.a.work_hours,
        contour: x.a.contour,
        days: x.a.days,
        overtime_hours: ots(x),
        rate_table: x.a.rate_table ?? null,
      })),
      rates: n.assigns.flatMap((x) => x.rates),
      calendarFor: () => ({ calendar: n.t.calendar ?? null, hoursPerDay: n.hpd, own: Boolean(n.t.ownCalendar) }),
      resourceCalendar: (r) => resById.get(r.id)?.calendar ?? null,
      today: status,
    }).total;

  const ef0 = endOf(cpm0);

  // Hours left empty are "duration × hours a day × units": work them out now.
  for (const n of nodes.values()) {
    const stored = { start: n.start0, finish: n.finish0, segments: n.segs };
    for (const x of n.assigns) {
      if (x.workWasEmpty) x.a.work_hours = spreadOf(n, x, 0, stored).work;
    }
    n.barred = barredReason(n, status);
  }

  /** Planned overtime by resource and week, every task at its current dates. */
  const weeklyOvertime = (skip: Node | null): Map<string, number> => {
    const out = new Map<string, number>();
    for (const n of nodes.values()) {
      if (n === skip) continue;
      const withOt = n.assigns.filter((x) => x.ot > 0 && capOf(x.res) != null);
      if (!withOt.length) continue;
      const d = datesOf(n);
      for (const x of withOt) addWeeks(out, x.res.id, spreadOf(n, x, x.ot, d).days);
    }
    return out;
  };

  /** One working day off `n`: the overtime it needs and what that costs, or why it can't. */
  const priceStep = (n: Node): { ots: Map<string, number>; cost: number } | { blocked: string } => {
    const days = n.work0 - n.shorter;
    if (days <= 1) return { blocked: "it is down to one working day" };
    const current = n.assigns.map((x) => ({ ...x.a, overtime_hours: x.ot }));
    const need = regularDaysNeeded(current, n.hpd, n.clock);
    if (need <= 1) return { blocked: "its hours already fit in one working day" };
    const ots = new Map<string, number>();
    for (const x of n.assigns) {
      const fit = overtimeToFit(x.a, need - 1, n.hpd, n.clock);
      const ot = Math.max(x.ot, fit > EPS ? ceil2(fit) : 0);
      if (ot >= positive(x.a.work_hours) - EPS) return { blocked: `${x.res.name} has no regular hours left to move` };
      ots.set(x.a.id, ot);
    }
    const after = n.assigns.map((x) => ({ ...x.a, overtime_hours: ots.get(x.a.id)! }));
    if (overtimeDuration({ durationDays: days, hoursPerDay: n.hpd, before: current, after, clock: n.clock }) !== days - 1) {
      return { blocked: "overtime would not shorten it" };
    }
    const d = datesOf(n, n.shorter + 1);
    const weeks = weeklyOvertime(n);
    for (const x of n.assigns) {
      const ot = ots.get(x.a.id)!;
      if (!(ot > 0)) continue;
      const spread = spreadOf(n, x, ot, d);
      const limit = perDay * positive(x.a.units);
      const peak = Math.max(0, ...spread.days.map((day) => day.overtime));
      if (peak > limit + EPS) {
        return { blocked: `${x.res.name} would need more than ${fmtH(limit)} h overtime a day` };
      }
      const cap = capOf(x.res);
      if (cap != null) {
        const mine = new Map(weeks);
        addWeeks(mine, x.res.id, spread.days);
        for (const [key, h] of mine) {
          if (key.startsWith(`${x.res.id}|`) && h > cap + EPS) {
            return { blocked: `${x.res.name}: overtime cap ${fmtH(cap)} h/week` };
          }
        }
      }
    }
    const cost = costOf(n, (x) => ots.get(x.a.id)!, d) - costOf(n, (x) => x.ot, datesOf(n));
    return { ots, cost };
  };

  // --- shorten the cheapest critical task, a day at a time ------------------
  const steps: Step[] = [];
  const blocked = new Map<string, string>();
  let gained = 0;
  for (let guard = 0; gained < asked && guard < MAX_STEPS; guard++) {
    let best: { n: Node; ots: Map<string, number>; cost: number } | null = null;
    for (const n of nodes.values()) {
      const r = cpm.get(n.t.id);
      if (!r?.critical) continue;
      if (n.barred) {
        blocked.set(n.t.id, n.barred);
        continue;
      }
      const price = priceStep(n);
      if ("blocked" in price) {
        blocked.set(n.t.id, price.blocked);
        continue;
      }
      blocked.delete(n.t.id);
      const better =
        !best ||
        price.cost < best.cost - 0.005 ||
        (Math.abs(price.cost - best.cost) <= 0.005 &&
          ((cpm.get(n.t.id)?.es ?? 0) < (cpm.get(best.n.t.id)?.es ?? 0) ||
            ((cpm.get(n.t.id)?.es ?? 0) === (cpm.get(best.n.t.id)?.es ?? 0) && n.t.title.localeCompare(best.n.t.title) < 0)));
      if (better) best = { n, ots: price.ots, cost: price.cost };
    }
    if (!best) break;
    const prev = new Map(best.n.assigns.map((x) => [x.a.id, x.ot]));
    for (const x of best.n.assigns) x.ot = best.ots.get(x.a.id) ?? x.ot;
    best.n.shorter += 1;
    steps.push({ node: best.n, cost: best.cost, prev });
    cpm = runCpm();
    gained = ef0 - endOf(cpm);
  }

  // --- undo steps that did not bring the finish back --------------------------
  for (let again = true; again; ) {
    again = false;
    const latest = new Map<Node, Step>();
    for (const s of steps) latest.set(s.node, s);
    const order = [...latest.values()].sort((a, b) => b.cost - a.cost);
    for (const s of order) {
      const n = s.node;
      const keep = new Map(n.assigns.map((x) => [x.a.id, x.ot]));
      for (const x of n.assigns) x.ot = s.prev.get(x.a.id) ?? x.ot;
      n.shorter -= 1;
      const trial = runCpm();
      if (ef0 - endOf(trial) >= Math.min(gained, asked)) {
        cpm = trial;
        steps.splice(steps.lastIndexOf(s), 1);
        again = true;
        break;
      }
      for (const x of n.assigns) x.ot = keep.get(x.a.id) ?? x.ot;
      n.shorter += 1;
    }
  }
  cpm = runCpm();
  gained = Math.max(0, ef0 - endOf(cpm));

  // --- the result ------------------------------------------------------------
  const changes: RecoverChange[] = [];
  const moves: RecoverMove[] = [];
  const firstStep = new Map<Node, number>();
  steps.forEach((s, i) => {
    if (!firstStep.has(s.node)) firstStep.set(s.node, i);
  });
  for (const n of nodes.values()) {
    const d = datesOf(n);
    const from = { start: n.t.start, finish: n.t.finish };
    const moved = d.start !== n.start0 || d.finish !== n.finish0;
    if (n.shorter > 0) {
      const overtime: RecoverOvertime[] = n.assigns
        .filter((x) => Math.abs(x.ot - x.ot0) > EPS || x.workWasEmpty)
        .map((x) => ({
          assignmentId: x.a.id,
          resourceId: x.res.id,
          resourceName: x.res.name,
          before: round2(x.ot0),
          after: round2(x.ot),
          workHours: x.workWasEmpty ? round2(positive(x.a.work_hours)) : null,
        }));
      const addedHours = round2(overtime.reduce((h, o) => h + o.after - o.before, 0));
      const addedCost = round2(
        costOf(n, (x) => x.ot, d) - costOf(n, (x) => x.ot0, { start: n.start0, finish: n.finish0, segments: n.segs })
      );
      const who = overtime
        .filter((o) => o.after - o.before > EPS)
        .map((o) => `${o.resourceName} +${fmtH(o.after - o.before)} h`)
        .join(", ");
      const reason = `Overtime (${who}): ${plural(n.shorter, "working day")} shorter, +${formatMoney(addedCost)}`;
      changes.push({
        taskId: n.t.id,
        title: n.t.title,
        shorterBy: n.shorter,
        from,
        to: { start: d.start, finish: d.finish },
        overtime,
        addedHours,
        addedCost,
        reason,
      });
      moves.push({ taskId: n.t.id, title: n.t.title, from, to: { start: d.start, finish: d.finish }, kind: "overtime", reason });
    } else if (moved) {
      const delta = deltaOf(n);
      moves.push({
        taskId: n.t.id,
        title: n.t.title,
        from,
        to: { start: d.start, finish: d.finish },
        kind: "follows",
        reason:
          delta <= 0
            ? `Earlier by ${plural(-delta, "working day")}: a task before it finishes sooner with overtime`
            : `Later by ${plural(delta, "working day")}: it finishes with a task that is now shorter`,
      });
    }
  }
  changes.sort((a, b) => {
    const na = nodes.get(a.taskId)!;
    const nb = nodes.get(b.taskId)!;
    return (firstStep.get(na) ?? 0) - (firstStep.get(nb) ?? 0);
  });
  moves.sort((a, b) => a.to.start.localeCompare(b.to.start) || a.title.localeCompare(b.title));

  const finishBefore = maxDate([...nodes.values()].map((n) => n.finish0));
  const finishAfter = maxDate([...nodes.values()].map((n) => datesOf(n).finish));
  const addedCost = round2(changes.reduce((s, c) => s + c.addedCost, 0));
  const addedHours = round2(changes.reduce((s, c) => s + c.addedHours, 0));
  // Only what still stands in the way: critical tasks after the plan.
  const stillBlocked = [...blocked.entries()]
    .filter(([id]) => cpm.get(id)?.critical)
    .map(([taskId, reason]) => ({ taskId, title: nodes.get(taskId)!.t.title, reason }));
  const shortfall =
    gained >= asked
      ? null
      : !nodes.size
        ? "The schedule has no dated tasks."
        : gained === 0
          ? `No critical task can take overtime${stillBlocked.length ? ` (${stillBlocked.slice(0, 3).map((b) => `“${b.title}”: ${b.reason}`).join("; ")})` : ""}.`
          : `Only ${plural(gained, "working day")} can come back with overtime within the caps.`;

  return {
    asked,
    gained,
    finish: { before: finishBefore, after: finishAfter },
    changes,
    moves,
    addedCost,
    addedHours,
    blocked: stillBlocked,
    shortfall,
  };
}

function linkType(raw: string | null | undefined): "FS" | "SS" | "FF" | "SF" {
  const t = (raw ?? "FS").toUpperCase();
  return t === "SS" || t === "FF" || t === "SF" ? t : "FS";
}

function capOf(res: RecoverResource): number | null {
  const cap = res.max_overtime_week;
  return cap != null && Number.isFinite(cap) && cap >= 0 ? cap : null;
}

function addWeeks(into: Map<string, number>, resourceId: string, days: readonly { date: string; overtime: number }[]) {
  for (const d of days) {
    if (!(d.overtime > 0)) continue;
    const key = `${resourceId}|${mondayIso(d.date)}`;
    into.set(key, (into.get(key) ?? 0) + d.overtime);
  }
}

function maxDate(list: readonly string[]): string | null {
  let out: string | null = null;
  for (const d of list) if (!out || d > out) out = d;
  return out;
}

/** Why a task can't take overtime, or null when it can. */
function barredReason(n: Node, status: string): string | null {
  const t = n.t;
  if (t.milestone) return "it is a milestone";
  if (t.date_locked) return "its dates are locked";
  if (t.status === "done" || positive(t.progress) >= 100) return "it is finished";
  if (t.status === "in_progress" || positive(t.progress) > 0 || day10(t.actual_start) || n.start0 < status) {
    return "it has started";
  }
  if ((t.constraint_type ?? "").toUpperCase() === "MFO") return "it must finish on a set date";
  if (t.quantityDriven) return "its duration comes from its quantity";
  if (!n.assigns.length) return "nobody is assigned to it";
  if (!n.assigns.some((x) => positive(x.a.work_hours) > 0 || x.a.work_hours == null)) return "it has no hours";
  return null;
}
