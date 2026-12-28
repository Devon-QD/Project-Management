/**
 * Summary tasks in the critical path (1.57). As Microsoft Project applies
 * them:
 * - A summary is not work of its own: it takes no part in the passes, and its
 *   dates, float and "critical" come from the unfinished tasks under it.
 * - A link to a summary holds every task under it; a link from a summary
 *   waits for all of them (its finish) or for the first to start (its start).
 * - A "start no earlier than" or "finish no later than" date on a summary
 *   holds the tasks under it.
 *
 * Each summary with links gets up to two hidden zero-length steps, one before
 * its tasks and one after them, so the network stays linear in tasks and
 * links. Results come back for the caller's rows only.
 *
 * Pure: no stores, no I/O.
 */
import type { CpmLink, CpmResult, CpmTask } from "@/lib/schedule/cpm";

const GATE_PREFIX = "\u0000summary:";

/** Hidden steps (these, and elapsed lags) start with this. */
export function isHiddenStep(id: string): boolean {
  return id.charCodeAt(0) === 0;
}

export type SummaryPlan = {
  /** The rows (summaries emptied), then the hidden steps. The input itself when there are no summaries. */
  tasks: readonly CpmTask[];
  /** Summary id → the tasks under it that are not summaries. */
  leaves: ReadonlyMap<string, readonly string[]>;
};

const NONE: ReadonlyMap<string, readonly string[]> = new Map();

function linksOf(t: CpmTask): CpmLink[] {
  return t.links ?? (t.depends_on ?? []).map((id) => ({ id }));
}

export function expandSummaries(input: readonly CpmTask[]): SummaryPlan {
  if (!input.some((t) => t.parent)) return { tasks: input, leaves: NONE };
  const byId = new Map(input.map((t) => [t.id, t]));
  const parentOf = (id: string) => {
    const p = byId.get(id)?.parent;
    return p && p !== id && byId.has(p) ? p : null;
  };
  const summaries = new Set<string>();
  for (const id of byId.keys()) {
    const p = parentOf(id);
    if (p) summaries.add(p);
  }
  if (!summaries.size) return { tasks: input, leaves: NONE };

  const above = new Map<string, string[]>();
  const leaves = new Map<string, string[]>([...summaries].map((id) => [id, []]));
  for (const id of byId.keys()) {
    const up: string[] = [];
    const seen = new Set([id]);
    for (let p = parentOf(id); p && !seen.has(p); p = parentOf(p)) {
      seen.add(p);
      up.push(p);
    }
    above.set(id, up);
    if (!summaries.has(id)) for (const p of up) leaves.get(p)!.push(id);
  }

  const extra = new Map<string, CpmLink[]>();
  const add = (id: string, l: CpmLink) => {
    const list = extra.get(id);
    if (list) list.push(l);
    else extra.set(id, [l]);
  };
  const steps: CpmTask[] = [];
  const afterGate = new Map<string, string | null>();
  /** The step that finishes with the last task under a summary. */
  const after = (id: string): string | null => {
    const known = afterGate.get(id);
    if (known !== undefined) return known;
    const own = leaves.get(id)!;
    const gate = own.length ? `${GATE_PREFIX}after:${id}` : null;
    afterGate.set(id, gate);
    if (gate) {
      const s = byId.get(id)!;
      steps.push({
        id: gate,
        duration_days: 0,
        milestone: true,
        calendar: s.calendar,
        hoursPerDay: s.hoursPerDay,
        links: own.map((l) => ({ id: l, type: "FF", lag: 0 })),
        ...(s.constraint?.type === "FNLT" ? { constraint: s.constraint } : {}),
      });
    }
    return gate;
  };
  /** The task under a summary that starts first. */
  const first = (id: string): string | null => {
    let best: string | null = null;
    let at = "";
    for (const l of leaves.get(id)!) {
      const start = byId.get(l)!.start ?? "9999";
      if (best == null || start < at) {
        best = l;
        at = start;
      }
    }
    return best;
  };
  /** A link's predecessor, when that is a summary; null when it cannot hold this task. */
  const resolve = (l: CpmLink, owner: string): CpmLink | null => {
    if (!byId.has(l.id) || !summaries.has(l.id)) return l;
    // Project has no links between a task and a summary it sits under.
    if (l.id === owner || above.get(owner)!.includes(l.id)) return null;
    const type = l.type ?? "FS";
    const to = type === "SS" || type === "SF" ? first(l.id) : after(l.id);
    return to ? { ...l, id: to } : null;
  };

  for (const id of summaries) {
    const s = byId.get(id)!;
    if (!leaves.get(id)!.length) continue;
    const starts: CpmLink[] = [];
    const ends: CpmLink[] = [];
    for (const l of linksOf(s)) {
      if (!byId.has(l.id) || l.id === id) continue;
        // A link from a task under this summary would be a loop.
      if (above.get(l.id)!.includes(id)) continue;
      const r = resolve(l, id);
      if (r) (l.type === "FF" || l.type === "SF" ? ends : starts).push(r);
    }
    const snet = s.constraint?.type === "SNET" && s.constraint.offset != null ? s.constraint : null;
    // The step carries the link's own date; the tasks then start (or finish) after it.
    const gate = (kind: "start" | "end", links: CpmLink[], type: "FS" | "FF") => {
      const g = `${GATE_PREFIX}${kind}:${id}`;
      steps.push({
        id: g,
        duration_days: 0,
        milestone: true,
        calendar: s.calendar,
        hoursPerDay: s.hoursPerDay,
        links,
        ...(kind === "start" && snet ? { constraint: snet } : {}),
      });
      for (const l of leaves.get(id)!) add(l, { id: g, type, lag: 0 });
    };
    if (starts.length || snet) {
        gate("start", starts, "FS");
    }
    if (ends.length) gate("end", ends, "FF");
    if (s.constraint?.type === "FNLT" && s.constraint.offset != null) {
        after(id);
    }
  }

  const rows = input.map((t): CpmTask => {
    if (summaries.has(t.id)) {
      return {
        id: t.id,
        parent: t.parent,
        duration_days: 0,
        milestone: true,
        links: [],
        calendar: t.calendar,
        hoursPerDay: t.hoursPerDay,
        deadline: t.deadline,
      };
    }
    const own = linksOf(t);
    const more = extra.get(t.id);
    if (!more && !own.some((l) => summaries.has(l.id))) return t;
    const links = own.map((l) => resolve(l, t.id)).filter((l): l is CpmLink => l != null);
    return { ...t, links: more ? [...links, ...more] : links };
  });
  return { tasks: steps.length ? [...rows, ...steps] : rows, leaves };
}

/**
 * A summary's result from its tasks': first start to last finish, the least
 * float of its unfinished tasks, critical when one of them is (or when it
 * finishes past its own deadline). A finished summary has no float and is
 * not critical, as a finished task.
 *
 * `readStart` / `readFinish` put a task's offset on the summary's calendar.
 */
export function rollUpSummary(
  id: string,
  leaves: readonly string[],
  resultOf: (id: string) => CpmResult,
  isDone: (id: string) => boolean,
  deadline: number | null | undefined,
  readStart: (leaf: string, offset: number) => number,
  readFinish: (leaf: string, offset: number) => number
): CpmResult {
  let es = Infinity;
  let ef = -Infinity;
  let slack = Infinity;
  let free = Infinity;
  let critical = false;
  for (const l of leaves) {
    const r = resultOf(l);
    es = Math.min(es, readStart(l, r.es));
    ef = Math.max(ef, readFinish(l, r.ef));
    if (isDone(l)) continue;
    slack = Math.min(slack, r.slack);
    free = Math.min(free, r.freeFloat);
    critical ||= r.critical;
  }
  if (!leaves.length) return { id, es: 0, ef: 0, ls: 0, lf: 0, slack: 0, freeFloat: 0, critical: false };
  const open = slack !== Infinity;
  if (open && deadline != null && Number.isFinite(deadline)) {
    slack = Math.min(slack, Number(deadline) - ef);
    if (slack <= 0) critical = true;
  }
  if (!open) return { id, es, ef, ls: es, lf: ef, slack: 0, freeFloat: 0, critical: false };
  return { id, es, ef, ls: es + slack, lf: ef + slack, slack, freeFloat: free, critical };
}
