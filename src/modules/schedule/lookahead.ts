import { dayToIso, isoToDay, type Span } from "@/modules/schedule/gantt-model";
import type { Task } from "@/modules/tasks/store";

/** SPEC / Phase B: one 3-week look-ahead = next 21 calendar days, inclusive of as-of. */
export const LOOKAHEAD_DAYS = 21;

export type LookaheadWindow = {
  from: string;
  to: string;
};

const CLOSED = new Set<Task["status"]>(["done", "na", "cancelled"]);

export function lookaheadWindow(asOf: string): LookaheadWindow {
  const from = asOf.slice(0, 10);
  return { from, to: dayToIso(isoToDay(from) + LOOKAHEAD_DAYS - 1) };
}

/** Inclusive [today, today+20] used to zoom the Gantt (no pad, no min-width expand). */
export function lookaheadSpan(today: number): Span {
  return { start: today, end: today + LOOKAHEAD_DAYS - 1 };
}

export function isOpenScheduleTask(task: Pick<Task, "status" | "deleted_at">) {
  return !task.deleted_at && !CLOSED.has(task.status);
}

/** True when the stored start/finish overlaps the window. Does not rewrite dates. */
export function taskOverlapsLookahead(
  task: Pick<Task, "start_date" | "end_date">,
  window: LookaheadWindow
): boolean {
  const start = (task.start_date ?? task.end_date)?.slice(0, 10);
  const end = (task.end_date ?? task.start_date)?.slice(0, 10);
  if (!start || !end) return false;
  return start <= window.to && end >= window.from;
}

function parentIdSet(tasks: Task[]) {
  return new Set(
    tasks
      .filter((t) => !t.deleted_at)
      .map((t) => t.parent_id)
      .filter((id): id is string => Boolean(id))
  );
}

/**
 * Unfinished leaves that start, finish, or are in progress in the next 21 days.
 * Same Task objects — never copies. Shared by Field, reports, and the Gantt filter.
 */
export function lookaheadLeaves(tasks: Task[], asOf: string): Task[] {
  const window = lookaheadWindow(asOf);
  const parents = parentIdSet(tasks);
  return tasks.filter(
    (t) =>
      isOpenScheduleTask(t) &&
      !parents.has(t.id) &&
      taskOverlapsLookahead(t, window)
  );
}

/**
 * Lookahead leaves plus ancestor WBS rows so the Gantt keeps outline order.
 * Returns the original task objects in original order — not a second list.
 */
export function filterLookaheadTasks(tasks: Task[], asOf: string): Task[] {
  const leaves = lookaheadLeaves(tasks, asOf);
  if (!leaves.length) return [];
  const keep = new Set(leaves.map((t) => t.id));
  const byId = new Map(tasks.map((t) => [t.id, t]));
  for (const leaf of leaves) {
    let parentId = leaf.parent_id;
    while (parentId && byId.has(parentId) && !keep.has(parentId)) {
      keep.add(parentId);
      parentId = byId.get(parentId)?.parent_id ?? null;
    }
  }
  return tasks.filter((t) => keep.has(t.id));
}

/** Date shown on Field / report rows: start if it falls in-window, else finish. */
export function lookaheadDisplayDate(
  task: Pick<Task, "start_date" | "end_date">,
  window: LookaheadWindow
): string {
  const start = task.start_date?.slice(0, 10);
  const end = task.end_date?.slice(0, 10);
  if (start && start >= window.from && start <= window.to) return start;
  if (end && end >= window.from && end <= window.to) return end;
  return end ?? start ?? window.from;
}
