import { roleHasPermission } from "@/lib/permissions/matrix";
import {
  fieldEditScopeNeeded,
  taskEditScopeNeeded,
  type PermissionScopeNeeded,
} from "@/lib/permissions/scope";
import type { Task } from "@/modules/tasks/store";

export function canEditTaskAs(
  role: string,
  actorId: string,
  task: Pick<Task, "assignee_id" | "ball_in_court_id">
): boolean {
  return roleHasPermission(role, "tasks.edit", {
    scopeNeeded: taskEditScopeNeeded({ sub: actorId }, task),
  });
}

export function canFieldEditAs(
  role: string,
  actor: { sub: string; full_name: string; email: string },
  createdBy: string | null | undefined,
  permission: string = "field.edit"
): boolean {
  const scopeNeeded: PermissionScopeNeeded = fieldEditScopeNeeded(actor, createdBy);
  return roleHasPermission(role, permission, { scopeNeeded });
}
