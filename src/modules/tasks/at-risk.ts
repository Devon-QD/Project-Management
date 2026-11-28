import type { Task } from "@/modules/tasks/store";

/** Dedicated flag — not a status. Blocked stays field/RFI; dates stay stored. */
export function isAtRisk(
  task: Pick<Task, "at_risk"> | { at_risk?: boolean | null }
): boolean {
  return task.at_risk === true;
}

export function isOpenAtRisk(
  task: Pick<Task, "at_risk" | "status"> | { at_risk?: boolean | null; status?: string }
): boolean {
  if (!isAtRisk(task)) return false;
  const status = task.status;
  return status !== "done" && status !== "na" && status !== "cancelled";
}
