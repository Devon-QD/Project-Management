import type { Task } from "@/modules/tasks/store";

export type PlanTone = "on_plan" | "slipping" | "late";

/** How far done work trails the plan: over 4 points slips, over 15 is late. */
export function planTone(done: number, planned: number | null): PlanTone {
  if (planned == null) return "on_plan";
  const gap = planned - done;
  return gap > 15 ? "late" : gap > 4 ? "slipping" : "on_plan";
}

const DAY = 86_400_000;

/**
 * Where one task's plan says it should be at the end of `todayIso`: straight
 * line over its baseline dates, or its own dates when it has no baseline.
 */
export function plannedTaskPct(
  t: Pick<Task, "start_date" | "end_date" | "baseline_start" | "baseline_due">,
  todayIso: string
): number | null {
  const end = Date.parse(t.baseline_due ?? t.end_date ?? "");
  const today = Date.parse(todayIso);
  if (!Number.isFinite(end) || !Number.isFinite(today)) return null;
  const s = Date.parse(t.baseline_start ?? t.start_date ?? "");
  const start = Number.isFinite(s) ? Math.min(s, end) : end;
  if (today >= end) return 100;
  if (today < start) return 0;
  return (((today - start) / DAY + 1) / ((end - start) / DAY + 1)) * 100;
}
