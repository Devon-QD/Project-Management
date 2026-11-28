import type { SessionPayload } from "@/lib/auth/session";
import type { Task } from "@/modules/tasks/store";

export type PermissionScopeNeeded = "own" | "project" | "all";

/** Scope required to edit a task: assignee or explicit ball-in-court holder, else project-wide. */
export function taskEditScopeNeeded(
  session: Pick<SessionPayload, "sub">,
  task: Pick<Task, "assignee_id" | "ball_in_court_id">
): PermissionScopeNeeded {
  const actorId = task.ball_in_court_id ?? task.assignee_id;
  if (actorId && actorId === session.sub) return "own";
  if (task.assignee_id && task.assignee_id === session.sub) return "own";
  return "project";
}

/** Scope for field edits keyed on the record author (name or user id). */
export function fieldEditScopeNeeded(
  session: Pick<SessionPayload, "sub" | "full_name" | "email">,
  createdBy: string | null | undefined
): PermissionScopeNeeded {
  if (!createdBy) return "project";
  if (
    createdBy === session.sub ||
    createdBy === session.full_name ||
    createdBy === session.email
  ) {
    return "own";
  }
  return "project";
}