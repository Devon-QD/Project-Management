import { dayIso, isoDay } from "@/lib/schedule/progress";
import { daysBetween, eventDay } from "@/modules/insights/dates";
import {
  CFD_BOARD_STATUSES,
  type CfdPoint,
  type StatusEventLike,
  type TaskLike,
} from "@/modules/insights/types";
import type { TaskStatus } from "@/modules/tasks/store";

function boardStatus(status: TaskStatus | null | undefined): TaskStatus {
  if (status && (CFD_BOARD_STATUSES as readonly string[]).includes(status)) {
    return status;
  }
  if (status === "cancelled" || status === "na") return status;
  return "todo";
}

/**
 * Cumulative flow: for each day, count of tasks in each status
 * reconstructed from status history (last transition ≤ day).
 * Tasks with no events use current status from `asOf` backward only on asOf day
 * unless we invent a birth — we treat first event as birth; pre-birth omitted.
 */
export function buildCfdSeries(input: {
  events: StatusEventLike[];
  tasks: TaskLike[];
  asOf: string;
  /** Max history days (default ~90). */
  maxDays?: number;
}): CfdPoint[] {
  const asOf = input.asOf.slice(0, 10);
  const maxDays = input.maxDays ?? 90;
  const byTask = new Map<string, StatusEventLike[]>();
  for (const e of input.events) {
    const list = byTask.get(e.task_id) ?? [];
    list.push(e);
    byTask.set(e.task_id, list);
  }
  for (const list of byTask.values()) {
    list.sort((a, b) => a.changed_at.localeCompare(b.changed_at));
  }

  const liveIds = new Set(
    input.tasks.filter((t) => !t.deleted_at).map((t) => t.id)
  );

  let start = asOf;
  for (const e of input.events) {
    const d = eventDay(e.changed_at);
    if (d < start) start = d;
  }
  const minStart = dayIso(isoDay(asOf) - maxDays + 1);
  if (start < minStart) start = minStart;

  const days = daysBetween(start, asOf);
  const points: CfdPoint[] = [];

  // Pointer per task into its event list
  const idx = new Map<string, number>();
  const current = new Map<string, TaskStatus>();

  for (const day of days) {
    for (const [taskId, list] of byTask) {
      if (!liveIds.has(taskId) && !byTask.has(taskId)) continue;
      let i = idx.get(taskId) ?? 0;
      while (i < list.length && eventDay(list[i]!.changed_at) <= day) {
        current.set(taskId, boardStatus(list[i]!.to_status));
        i += 1;
      }
      idx.set(taskId, i);
    }

    // On asOf, include live tasks that never emitted an event.
    if (day === asOf) {
      for (const t of input.tasks) {
        if (t.deleted_at) continue;
        if (!current.has(t.id)) current.set(t.id, boardStatus(t.status));
      }
    }

    const counts: Partial<Record<TaskStatus, number>> = {};
    for (const s of CFD_BOARD_STATUSES) counts[s] = 0;
    for (const status of current.values()) {
      const key = boardStatus(status);
      if ((CFD_BOARD_STATUSES as readonly string[]).includes(key)) {
        counts[key] = (counts[key] ?? 0) + 1;
      }
    }
    points.push({ date: day, counts });
  }

  return points;
}

export { CFD_BOARD_STATUSES };
