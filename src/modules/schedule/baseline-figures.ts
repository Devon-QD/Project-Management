/**
 * What a baseline keeps besides dates (1.38), as Microsoft Project's Set
 * Baseline does: each task's duration, work and own cost, and the cost
 * spread by day. Earned value then measures against the cost as it was
 * planned, not against today's rates on the baseline's dates.
 *
 * Server only (reads the stores).
 */
import { projectScheduleCost } from "@/modules/budget/schedule-cost";
import { computeBuiltinFieldValues } from "@/modules/custom-fields/compute";
import type { BaselineFigures } from "@/modules/schedule/baselines";
import type { Task } from "@/modules/tasks/store";

const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;

/** Duration (working days), own work (h) and own cost of each task, and the cost by day. */
export function baselineFigures(projectId: string, tasks: Task[], opts?: { today?: string }): BaselineFigures {
  const cost = projectScheduleCost(projectId, { tasks, today: opts?.today });
  const dur = computeBuiltinFieldValues(projectId, tasks, ["@duration"], { today: opts?.today });
  const durations = dur.values["@duration"] ?? [];
  const at = new Map(dur.ids.map((id, i) => [id, i]));
  const out: BaselineFigures["tasks"] = new Map();
  for (const t of tasks) {
    const d = durations[at.get(t.id) ?? -1];
    out.set(t.id, {
      duration: typeof d === "number" && Number.isFinite(d) ? round(d, 2) : null,
      work: typeof t.work_hours === "number" && Number.isFinite(t.work_hours) ? round(t.work_hours, 2) : null,
      cost: round(cost.byTask[t.id] ?? 0, 2),
    });
  }
  return {
    tasks: out,
    costs: {
      total: cost.total,
      undated: cost.undated,
      uncoded: cost.uncoded,
      by_cost_code: { ...cost.byCostCode },
      by_day: cost.byDay.map((d) => ({ date: d.date, cost: d.cost })),
    },
  };
}
