/**
 * The critical path for "Recover the finish" (1.57), on the Gantt's rules
 * (cpm-inputs.ts): finished work is never critical, started work stays where
 * it started, hand-dated tasks sit on their dates, links on summaries hold
 * the tasks under them, and every task counts on its own calendar.
 *
 * One thing differs on purpose: deadlines and "must finish by" dates do not
 * make a task critical here, because shortening it would not bring the
 * project finish back. "Critical" means "drives the finish".
 *
 * ## Two runs
 *
 * On the Gantt a hand-dated task never moves. A recovery plan has to move
 * it, or shortening the task before it would bring nothing back. So:
 *
 * 1. Where everything goes: a hand-dated task follows its predecessors and
 *    keeps the gap (or overlap) it was given.
 * 2. What drives the finish: every task held at the place from run 1, with
 *    the real links. A gap someone left is float for the task before it, as
 *    on the Gantt.
 *
 * Pure (no I/O, no stores).
 */
import {
  computeCpm,
  cpmConstraintOffset,
  cpmDurationDays,
  type CpmLink,
  type CpmResult,
  type CpmTask,
} from "@/lib/schedule/cpm";
import { BUILT_IN_CALENDAR, type WorkCalendar } from "@/lib/working-days";

/** One task, summaries included. Dates are YYYY-MM-DD. */
export type NetworkTask = {
  id: string;
  parent: string | null;
  start: string | null;
  finish: string | null;
  milestone: boolean;
  calendar: WorkCalendar | null;
  hoursPerDay: number | null;
  links: CpmLink[];
  constraint_type: string | null;
  constraint_date: string | null;
  started: boolean;
  done: boolean;
  manual: boolean;
};

export type NetworkPlace = {
  /** Working days (its own calendar) from where it was at the start; negative = earlier. */
  shift: number;
  es: number;
  ef: number;
  /** Drives the project finish. */
  critical: boolean;
};

/**
 * The network, ready to run again with some tasks shorter: `durationOf`
 * answers a task's current working days (null = as stored).
 */
export function recoverNetwork(
  tasks: readonly NetworkTask[]
): (durationOf: (id: string) => number | null) => Map<string, NetworkPlace> {
  const origin =
    tasks
      .map((t) => t.start)
      .filter((d): d is string => Boolean(d))
      .sort()[0] ?? null;
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const parentOf = (id: string) => {
    const p = byId.get(id)?.parent;
    return p && p !== id && byId.has(p) ? p : null;
  };
  const summaries = new Set<string>();
  for (const t of tasks) {
    const p = parentOf(t.id);
    if (p) summaries.add(p);
  }
  const above = (id: string) => {
    const out: string[] = [];
    const seen = new Set([id]);
    for (let p = parentOf(id); p && !seen.has(p); p = parentOf(p)) {
      seen.add(p);
      out.push(p);
    }
    return out;
  };
  const aboveOf = new Map(tasks.map((t) => [t.id, above(t.id)]));
  const daysOf = (t: NetworkTask) => t.calendar ?? BUILT_IN_CALENDAR;
  const stored = new Map(
    tasks.map((t) => [t.id, t.milestone ? 0 : cpmDurationDays(t.start, t.finish, daysOf(t))])
  );
  const linksOf = (t: NetworkTask) => t.links.filter((l) => byId.has(l.id));
  /** Links to a summary that hold when a task under it starts. */
  const holdsStart = (l: CpmLink) => (l.type ?? "FS") === "FS" || l.type === "SS";
  /** A task's own links and those its summaries pass down. */
  const allLinks = (t: NetworkTask): CpmLink[] => [
    ...linksOf(t),
    ...aboveOf.get(t.id)!.flatMap((s) =>
      linksOf(byId.get(s)!).filter((l) => holdsStart(l) && l.id !== s && !aboveOf.get(l.id)!.includes(s))
    ),
  ];
  const pinOf = (t: NetworkTask) =>
    t.start && origin && (t.started || t.done || t.manual)
      ? cpmConstraintOffset(origin, "SNET", t.start, daysOf(t))
      : null;
  const constraintOf = (t: NetworkTask) => ({
    type: t.constraint_type,
    offset: origin ? cpmConstraintOffset(origin, t.constraint_type, t.constraint_date, daysOf(t)) : null,
  });
  const base = (t: NetworkTask, duration = stored.get(t.id)!): CpmTask => ({
    id: t.id,
    duration_days: duration,
    milestone: t.milestone,
    links: linksOf(t),
    calendar: t.calendar,
    hoursPerDay: t.hoursPerDay,
    done: t.done,
    parent: t.parent,
    start: t.start,
  });
  const run = (list: CpmTask[]) => new Map<string, CpmResult>(computeCpm(list, { origin }).map((r) => [r.id, r]));

  // Where everything is now, and where links alone would put each hand-dated task.
  const follows = tasks.filter(
    (t) =>
      !summaries.has(t.id) &&
      t.manual &&
      !t.started &&
      !t.done &&
      pinOf(t) != null &&
      t.constraint_type !== "MSO" &&
      t.constraint_type !== "MFO" &&
      allLinks(t).length > 0
  );
  const probe = (id: string) => `probe:${id}`;
  const now = run([
    ...tasks.map((t) => ({ ...base(t), pin: pinOf(t), constraint: constraintOf(t) })),
    ...follows.map((t) => ({ ...base(t), id: probe(t.id), parent: null, links: allLinks(t) })),
  ]);
  const gap = new Map(follows.map((t) => [t.id, now.get(t.id)!.es - now.get(probe(t.id))!.es]));

  /** Run 1: where everything goes. */
  const place = (durationOf: (id: string) => number | null) =>
    run(
      tasks.map((t) => {
        const row = base(t, durationOf(t.id) ?? undefined);
        const constraint = constraintOf(t);
        // What holds a summary's start is passed down to the tasks under it.
        if (summaries.has(t.id)) return { ...row, links: row.links!.filter((l) => !holdsStart(l)), constraint };
        row.links = allLinks(t);
        const g = gap.get(t.id);
        if (g == null) return { ...row, pin: pinOf(t), constraint };
        // "No earlier than" still holds, unless its date already broke it.
        const at = now.get(t.id)!;
        const kept =
          (t.constraint_type === "SNET" && (constraint.offset ?? Infinity) <= at.es) ||
          (t.constraint_type === "FNET" && (constraint.offset ?? Infinity) <= at.ef);
        return {
          ...row,
          links: row.links.map((l) => ({ ...l, lag: (l.lag ?? 0) + g })),
          ...(kept ? { constraint } : {}),
        };
      })
    );
  const placed0 = place(() => null);

  return (durationOf) => {
    const placed = place(durationOf);
    const shift = (id: string) => placed.get(id)!.es - placed0.get(id)!.es;
    /** Run 2: what drives the finish from there. */
    const held = run(
      tasks.map((t) => {
        const row = base(t, durationOf(t.id) ?? undefined);
        return summaries.has(t.id) ? row : { ...row, pin: (pinOf(t) ?? now.get(t.id)!.es) + shift(t.id) };
      })
    );
    const out = new Map<string, NetworkPlace>();
    for (const t of tasks) {
      if (summaries.has(t.id)) continue;
      const r = held.get(t.id)!;
      out.set(t.id, { shift: shift(t.id), es: r.es, ef: r.ef, critical: r.critical });
    }
    return out;
  };
}
