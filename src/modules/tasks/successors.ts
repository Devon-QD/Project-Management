/**
 * Successor links (1.11.0). A successor link "B follows A" is stored on B's
 * own dependencies (B depends on A), so editing A's successors writes B
 * through the ordinary dependency action: B's version check, B's audit row
 * and the successor-shift preview all apply.
 */
import {
  dependencyList,
  linkLag,
  linkLagHours,
  linkType,
} from "@/modules/tasks/dependencies";
import type { DependencyType, Task, TaskDependency } from "@/modules/tasks/store";

export type SuccessorLink = {
  task: Task;
  type: DependencyType;
  /** Days; negative = lead. */
  lag_days: number;
  /** A lag given in hours (1.25): "h" and the exact hours; "ed"/"eh": elapsed clock hours (1.36). */
  lag_unit?: "h" | "ed" | "eh" | null;
  lag_hours?: number | null;
};

/** Tasks that depend on `taskId`, in schedule order (start date, then title). */
export function successorLinks(tasks: Task[], taskId: string): SuccessorLink[] {
  const out: SuccessorLink[] = [];
  for (const t of tasks) {
    if (t.id === taskId) continue;
    const d = dependencyList(t).find((x) => x.depends_on_task_id === taskId);
    if (d) {
      out.push({
        task: t,
        type: linkType(d),
        lag_days: linkLag(d),
        ...keptLag(d),
      });
    }
  }
  return out.sort(
    (a, b) =>
      (a.task.start_date ?? "9999").localeCompare(b.task.start_date ?? "9999") ||
      a.task.title.localeCompare(b.task.title)
  );
}

/** A lag's unit and exact hours when it has them: working hours (1.25) or elapsed time (1.36). */
function keptLag(d: { lag_unit?: string | null; lag_hours?: number | null }): {
  lag_unit?: "h" | "ed" | "eh";
  lag_hours?: number;
} {
  const h = linkLagHours(d);
  if (h != null) return { lag_unit: "h", lag_hours: h };
  if ((d.lag_unit === "ed" || d.lag_unit === "eh") && typeof d.lag_hours === "number" && Number.isFinite(d.lag_hours)) {
    return { lag_unit: d.lag_unit, lag_hours: d.lag_hours };
  }
  return {};
}

/**
 * Every task `taskId` already depends on, directly or through others. Linking
 * one of them as a successor would close a loop.
 */
export function upstreamIds(
  tasks: Pick<Task, "id" | "dependencies">[],
  taskId: string
): Set<string> {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const seen = new Set<string>();
  const stack = dependencyList(byId.get(taskId)).map((d) => d.depends_on_task_id);
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const d of dependencyList(byId.get(id))) stack.push(d.depends_on_task_id);
  }
  return seen;
}

/**
 * Candidates for a new successor of `taskId`: not itself, not already a
 * successor. `loops` marks tasks upstream of it (linking them would close a
 * circle), so the picker can show them disabled.
 */
export function successorOptions(
  tasks: Task[],
  taskId: string
): { task: Task; loops: boolean }[] {
  const already = new Set(successorLinks(tasks, taskId).map((s) => s.task.id));
  const upstream = upstreamIds(tasks, taskId);
  return tasks
    .filter((t) => t.id !== taskId && !already.has(t.id))
    .map((t) => ({ task: t, loops: upstream.has(t.id) }));
}

/**
 * The successor's full predecessor list with its link to `predecessorId`
 * added, changed (type / lag) or removed (`link` null). Other links stay as
 * they are. This is what goes to setTaskDependenciesAction for the successor.
 */
export function withSuccessorLink(
  successor: Pick<Task, "dependencies">,
  predecessorId: string,
  link: { type: DependencyType; lag_days: number; lag_unit?: "h" | "ed" | "eh" | null; lag_hours?: number | null } | null
): {
  depends_on_task_id: string;
  type: DependencyType;
  lag_days: number;
  lag_unit?: "h" | "ed" | "eh" | null;
  lag_hours?: number | null;
}[] {
  // Hour lags (1.25) and elapsed lags (1.36) keep their hours, on this link and the others.
  const hoursOf = keptLag;
  const rows = dependencyList(successor as Pick<Task, "dependencies">)
    .filter((d) => d.depends_on_task_id !== predecessorId)
    .map((d: TaskDependency) => ({
      depends_on_task_id: d.depends_on_task_id,
      type: linkType(d),
      lag_days: linkLag(d),
      ...hoursOf(d),
    }));
  if (link) {
    rows.push({
      depends_on_task_id: predecessorId,
      type: link.type,
      lag_days: Math.max(-365, Math.min(365, Math.trunc(link.lag_days) || 0)),
      ...hoursOf(link),
    });
  }
  return rows;
}

/** "lag 2d", "lead 3d", "lag 4h", or "" for none. */
export function lagWords(lag: number, hours?: number | null) {
  if (hours != null) {
    const h = +Math.abs(hours).toFixed(2);
    return hours > 0 ? `lag ${h}h` : hours < 0 ? `lead ${h}h` : "";
  }
  return lag > 0 ? `lag ${lag}d` : lag < 0 ? `lead ${-lag}d` : "";
}
