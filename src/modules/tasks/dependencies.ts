import { elapsedLagDays, formatLag, isHourLag, type LagLike } from "@/lib/schedule/part-day";
import type { DependencyType, Task, TaskDependency } from "@/modules/tasks/store";

export const DEPENDENCY_TYPES: DependencyType[] = ["FS", "SS", "FF", "SF"];

export const DEPENDENCY_LABEL: Record<DependencyType, string> = {
  FS: "Finish → Start",
  SS: "Start → Start",
  FF: "Finish → Finish",
  SF: "Start → Finish",
};

const DAY_MS = 86_400_000;
const dayNum = (iso: string) =>
  Math.floor(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY_MS);
const dayIso = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);

/** Always an array — persistence extra / import rows can leave a non-iterable. */
export function dependencyList(
  task: Pick<Task, "dependencies"> | null | undefined
): TaskDependency[] {
  const deps = task?.dependencies;
  return Array.isArray(deps) ? deps : [];
}

export function linkType(d: Pick<TaskDependency, "type">): DependencyType {
  return d.type && DEPENDENCY_TYPES.includes(d.type) ? d.type : "FS";
}

export function linkLag(d: Pick<TaskDependency, "lag_days">): number {
  return Number.isFinite(d.lag_days) ? Math.trunc(d.lag_days as number) : 0;
}

/** The exact hours of a lag given in hours (1.25), else null. */
export function linkLagHours(d: LagLike): number | null {
  return isHourLag(d) ? d.lag_hours! : null;
}

/** Calendar days of an elapsed lag (1.36), rounded up; else the lag in days. */
function calendarLag(d: TaskDependency): number {
  const e = elapsedLagDays(d);
  return e != null ? Math.ceil(e - 1e-9) : linkLag(d);
}

/** "+4h" for an hour lag, "+2d" / "-1d" for days, "" for none. */
export function lagSuffix(lag: number, hours?: number | null): string {
  if (hours != null) return formatLag({ lag_unit: "h", lag_hours: hours }).replace("−", "-");
  return lag > 0 ? `+${lag}d` : lag < 0 ? `${lag}d` : "";
}

export function formatLink(d: TaskDependency) {
  if (elapsedLagDays(d) != null) return `${linkType(d)}${formatLag(d).replace("−", "-")}`;
  return `${linkType(d)}${lagSuffix(linkLag(d), linkLagHours(d))}`;
}

export function isFinished(t: Pick<Task, "status" | "progress">) {
  return t.status === "done" || t.progress >= 100;
}

export function isStarted(t: Pick<Task, "status" | "progress">) {
  return t.status === "in_progress" || isFinished(t) || t.progress > 0;
}

/**
 * True when linking `predecessorId` → `successorId` would close a loop
 * (including a self-link): the successor is already upstream of the predecessor.
 */
export function wouldCreateCycle(
  tasks: Pick<Task, "id" | "dependencies">[],
  successorId: string,
  predecessorId: string
) {
  if (successorId === predecessorId) return true;
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const seen = new Set<string>();
  const stack = [predecessorId];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === successorId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const d of dependencyList(byId.get(id))) stack.push(d.depends_on_task_id);
  }
  return false;
}

/**
 * Every task that would close a loop as a new predecessor of `taskId`:
 * the task itself and everything downstream of it. The same answer as
 * `wouldCreateCycle(tasks, taskId, p)` for each p, in one pass over the
 * links instead of one pass per candidate. The task panel's "Add
 * predecessor" list used to call wouldCreateCycle once per task, each call
 * rebuilding a whole-project map: about 3 s per redraw at 5,000 tasks.
 */
export function predecessorLoopIds(
  tasks: readonly Pick<Task, "id" | "dependencies">[],
  taskId: string
): Set<string> {
  // predecessor → its successors (the reverse of wouldCreateCycle's walk)
  const successors = new Map<string, string[]>();
  for (const t of tasks) {
    for (const d of dependencyList(t)) {
      const list = successors.get(d.depends_on_task_id);
      if (list) list.push(t.id);
      else successors.set(d.depends_on_task_id, [t.id]);
    }
  }
  const out = new Set<string>([taskId]);
  const stack = [taskId];
  while (stack.length) {
    const id = stack.pop()!;
    for (const s of successors.get(id) ?? []) {
      if (out.has(s)) continue;
      out.add(s);
      stack.push(s);
    }
  }
  return out;
}

/**
 * `wouldCreateCycle` for many links added one at a time (schedule import),
 * with the same answers, in near-linear time.
 *
 * A link can only close a loop when both ends sit in one strongly connected
 * component of the graph with every candidate link in it, so one pass of
 * Tarjan's algorithm over the candidates settles every other link. Links
 * inside a component are checked by a walk over the links accepted so far,
 * as `wouldCreateCycle` does. The walk only meets tasks of that component
 * (anything reachable from it and back is in it), so it stays small. A
 * schedule without loops costs one pass, however long its chains are.
 *
 * `candidates` are every link that may be offered, as [successor,
 * predecessor] ids. Offering a link not among them is allowed (it is
 * checked by a full walk).
 */
export function createCycleGuard(candidates: Iterable<readonly [string, string]>) {
  // successor → its predecessors (the direction wouldCreateCycle walks)
  const all = new Map<string, string[]>();
  for (const [succ, pred] of candidates) {
    const list = all.get(succ);
    if (list) list.push(pred);
    else all.set(succ, [pred]);
  }
  const component = stronglyConnected(all);
  /** Links accepted so far, successor → predecessors. */
  const accepted = new Map<string, string[]>();

  /** `within`: only tasks of this component can be on a path back. */
  const walk = (successorId: string, predecessorId: string, within: number | null) => {
    const seen = new Set<string>();
    const stack = [predecessorId];
    while (stack.length) {
      const id = stack.pop()!;
      if (id === successorId) return true;
      if (seen.has(id)) continue;
      seen.add(id);
      for (const p of accepted.get(id) ?? []) {
        if (within != null && component.get(p) !== within) continue;
        stack.push(p);
      }
    }
    return false;
  };

  return {
    /** Same answer as wouldCreateCycle over the accepted links. */
    wouldClose(successorId: string, predecessorId: string) {
      if (successorId === predecessorId) return true;
      const a = component.get(successorId);
      const b = component.get(predecessorId);
      // Both are candidates' ends in different components: no path back.
      if (a != null && b != null && a !== b) return false;
      // Same component: a path between them never leaves it. An end that is
      // in no candidate (a link that was not offered up front): full walk.
      return walk(successorId, predecessorId, a != null && a === b ? a : null);
    },
    accept(successorId: string, predecessorId: string) {
      const list = accepted.get(successorId);
      if (list) list.push(predecessorId);
      else accepted.set(successorId, [predecessorId]);
    },
  };
}

/** Component number for every id in the graph (iterative Tarjan: no deep recursion). */
function stronglyConnected(graph: Map<string, string[]>): Map<string, number> {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const comp = new Map<string, number>();
  let next = 0;
  let compNo = 0;
  const nodes = new Set<string>();
  for (const [s, preds] of graph) {
    nodes.add(s);
    for (const p of preds) nodes.add(p);
  }
  for (const root of nodes) {
    if (index.has(root)) continue;
    const work: { id: string; i: number }[] = [{ id: root, i: 0 }];
    index.set(root, next);
    low.set(root, next);
    next += 1;
    stack.push(root);
    onStack.add(root);
    while (work.length) {
      const frame = work[work.length - 1]!;
      const edges = graph.get(frame.id) ?? [];
      if (frame.i < edges.length) {
        const to = edges[frame.i++]!;
        if (!index.has(to)) {
          index.set(to, next);
          low.set(to, next);
          next += 1;
          stack.push(to);
          onStack.add(to);
          work.push({ id: to, i: 0 });
        } else if (onStack.has(to)) {
          low.set(frame.id, Math.min(low.get(frame.id)!, index.get(to)!));
        }
        continue;
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent) low.set(parent.id, Math.min(low.get(parent.id)!, low.get(frame.id)!));
      if (low.get(frame.id) === index.get(frame.id)) {
        let id: string;
        do {
          id = stack.pop()!;
          onStack.delete(id);
          comp.set(id, compNo);
        } while (id !== frame.id);
        compNo += 1;
      }
    }
  }
  return comp;
}

/**
 * Distinct simple cycles already present in predecessor links
 * (walk successor → predecessor). Caps paths so huge SCCs stay usable.
 */
export function findDependencyCycles(
  tasks: Pick<Task, "id" | "dependencies">[],
  limit = 20
): string[][] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const cycles: string[][] = [];
  const seenCycle = new Set<string>();
  const color = new Map<string, 0 | 1 | 2>();
  const path: string[] = [];

  function keyOf(cycle: string[]) {
    let min = 0;
    for (let i = 1; i < cycle.length; i++) {
      if (cycle[i]! < cycle[min]!) min = i;
    }
    const rotated = [...cycle.slice(min), ...cycle.slice(0, min)];
    return rotated.join(">");
  }

  function dfs(id: string) {
    if (cycles.length >= limit) return;
    const c = color.get(id) ?? 0;
    if (c === 1) {
      const i = path.indexOf(id);
      if (i >= 0) {
        const cycle = path.slice(i);
        const key = keyOf(cycle);
        if (!seenCycle.has(key)) {
          seenCycle.add(key);
          cycles.push(cycle);
        }
      }
      return;
    }
    if (c === 2 || !byId.has(id)) return;
    color.set(id, 1);
    path.push(id);
    for (const d of dependencyList(byId.get(id))) {
      dfs(d.depends_on_task_id);
      if (cycles.length >= limit) break;
    }
    path.pop();
    color.set(id, 2);
  }

  for (const t of tasks) {
    if ((color.get(t.id) ?? 0) === 0) dfs(t.id);
    if (cycles.length >= limit) break;
  }
  return cycles;
}

export type WaitingOn = {
  task: Task;
  type: DependencyType;
  lag: number;
  /** Human-readable unmet condition, e.g. "must finish first". */
  condition: string;
};

/**
 * Unmet predecessor conditions for moving `task` to `target`.
 * Starting needs FS (predecessor finished [+lag]) and SS (predecessor started
 * [+lag]); finishing additionally needs FF (finished) and SF (started).
 */
export function waitingOn(
  task: Task,
  byId: Map<string, Task>,
  today: string,
  target: "in_progress" | "done"
): WaitingOn[] {
  const out: WaitingOn[] = [];
  const todayN = dayNum(today);
  for (const d of dependencyList(task)) {
    const pred = byId.get(d.depends_on_task_id);
    if (
      !pred ||
      pred.deleted_at ||
      pred.status === "cancelled" ||
      pred.status === "na"
    )
      continue;
    const type = linkType(d);
    const lag = calendarLag(d);
    const needsFinish = type === "FS" || (target === "done" && type === "FF");
    const needsStart = type === "SS" || (target === "done" && type === "SF");
    if (needsFinish) {
      if (!isFinished(pred)) {
        out.push({ task: pred, type, lag, condition: "must finish first" });
      } else if (lag > 0 && pred.end_date && todayN < dayNum(pred.end_date) + lag) {
        out.push({ task: pred, type, lag, condition: `lag until ${dayIso(dayNum(pred.end_date) + lag)}` });
      }
    } else if (needsStart) {
      if (!isStarted(pred)) {
        out.push({ task: pred, type, lag, condition: "must start first" });
      } else if (lag > 0 && pred.start_date && todayN < dayNum(pred.start_date) + lag) {
        out.push({ task: pred, type, lag, condition: `lag until ${dayIso(dayNum(pred.start_date) + lag)}` });
      }
    }
  }
  return out;
}

/** "X (FS), Y (SS)" for what holds a task, or null (1.47.0: lists pass one shared lookup). */
export function waitingOnLabel(task: Task, byId: Map<string, Task>, today: string): string | null {
  if (task.status !== "todo" && task.status !== "blocked") return null;
  const waits = waitingOn(task, byId, today, "in_progress");
  return waits.length ? waits.map((w) => `${w.task.title} (${w.type})`).join(", ") : null;
}

export function waitingOnText(list: WaitingOn[]) {
  return list.map((w) => `${w.task.title} (${w.type}, ${w.condition})`).join("; ");
}

/**
 * Not started, scheduled start reached, but predecessors still hold it — or
 * explicitly status "blocked". Counted as "blocked" on tiles and digests.
 */
export function isBlocked(task: Task, byId: Map<string, Task>, today: string) {
  if (task.status === "blocked") return true;
  if (task.status !== "todo" || isStarted(task)) return false;
  if (!task.start_date || task.start_date > today) return false;
  return waitingOn(task, byId, today, "in_progress").length > 0;
}

export type SuccessorShift = {
  task: Task;
  from: { start: string | null; end: string | null };
  to: { start: string; end: string };
  /** Predecessor whose link forced the move. */
  via: Task;
  locked: boolean;
};

/**
 * Successor moves needed after `changedId`'s dates moved later: each
 * successor shifts forward (duration kept) just enough to satisfy its links,
 * transitively. Never pulls tasks earlier. Locked or undated successors are
 * reported (locked) but not moved, and nothing propagates past them.
 * Automatic successors are left out: rescheduling moves them.
 */
export function planSuccessorShifts(tasks: Task[], changedId: string): SuccessorShift[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const successors = new Map<string, Task[]>();
  for (const t of tasks) {
    for (const d of dependencyList(t)) {
      const list = successors.get(d.depends_on_task_id) ?? [];
      list.push(t);
      successors.set(d.depends_on_task_id, list);
    }
  }
  const dates = new Map<string, { s: number; e: number }>();
  const datesOf = (t: Task) => {
    const cur = dates.get(t.id);
    if (cur) return cur;
    if (!t.start_date && !t.end_date) return null;
    const s = dayNum(t.start_date ?? t.end_date!);
    const e = dayNum(t.end_date ?? t.start_date!);
    return { s, e: Math.max(s, e) };
  };

  const shifts = new Map<string, SuccessorShift>();
  const queue = [changedId];
  let guard = 0;
  while (queue.length && guard++ < tasks.length * tasks.length + 10) {
    const predId = queue.shift()!;
    const pred = byId.get(predId);
    const p = pred ? datesOf(pred) : null;
    if (!pred || !p) continue;
    for (const succ of successors.get(predId) ?? []) {
      if (succ.id === changedId || succ.status === "cancelled" || isFinished(succ)) continue;
      // Automatic tasks follow their links by themselves (auto-schedule).
      if (succ.schedule_mode === "auto") continue;
      const sd = datesOf(succ);
      if (!sd) continue;
      const dur = sd.e - sd.s;
      let minStart = -Infinity;
      for (const d of dependencyList(succ)) {
        if (d.depends_on_task_id !== predId) continue;
        const lag = calendarLag(d);
        const type = linkType(d);
        const req =
          type === "FS" ? p.e + 1 + lag
          : type === "SS" ? p.s + lag
          : type === "FF" ? p.e + lag - dur
          : p.s + lag - dur;
        minStart = Math.max(minStart, req);
      }
      if (minStart <= sd.s) continue;
      const locked = Boolean(succ.date_locked);
      const prev = shifts.get(succ.id);
      const fromDates = prev?.from ?? { start: succ.start_date, end: succ.end_date };
      shifts.set(succ.id, {
        task: succ,
        from: fromDates,
        to: { start: dayIso(minStart), end: dayIso(minStart + dur) },
        via: pred,
        locked,
      });
      if (locked) continue;
      dates.set(succ.id, { s: minStart, e: minStart + dur });
      queue.push(succ.id);
    }
  }
  return [...shifts.values()];
}
