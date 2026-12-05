/**
 * Server helpers for the task activity timeline (no "server-only" marker so
 * the task actions' unit tests can load it; it reads the audit table and
 * the persistence layer, so a client import fails the build anyway).
 */
import { listEntityAudit } from "@/lib/audit/query";
import type { SessionPayload } from "@/lib/auth/session";
import { requirePermission } from "@/lib/permissions/check";
import { taskEditScopeNeeded } from "@/lib/permissions/scope";
import { reloadSqlCollections } from "@/lib/persistence/sync";
import {
  describeTaskAudit,
  type TaskActivity,
  type TimelineChange,
} from "@/modules/tasks/activity";
import {
  getTaskTitle,
  listComments,
  listDateChanges,
  listStatusUpdates,
  listTaskStatusEvents,
  type Task,
} from "@/modules/tasks/store";

/** Collections the activity timeline reads (SQL is the source of truth). */
export const ACTIVITY_COLLECTIONS = [
  "tasks",
  "task_comments",
  "task_date_changes",
  "task_status_events",
  "task_status_updates",
] as const;

/** How many audit rows the timeline looks back over. */
export const ACTIVITY_AUDIT_LIMIT = 200;

/** Audited edits on the task, in words, newest first. Never throws. */
export async function taskAuditChanges(
  orgId: string,
  taskId: string
): Promise<TimelineChange[]> {
  try {
    const rows = await listEntityAudit({
      orgId,
      entityType: "task",
      entityId: taskId,
      limit: ACTIVITY_AUDIT_LIMIT,
    });
    const out: TimelineChange[] = [];
    for (const row of rows) {
      const change = describeTaskAudit(row, getTaskTitle);
      if (change) out.push(change);
    }
    return out;
  } catch (err) {
    console.warn("[activity] task audit read failed:", (err as Error).message);
    return [];
  }
}

export async function loadTaskActivity(
  orgId: string,
  task: Pick<Task, "id">
): Promise<TaskActivity> {
  return {
    comments: listComments(task.id),
    dateChanges: listDateChanges(task.id),
    statusEvents: listTaskStatusEvents(task.id),
    statusUpdates: listStatusUpdates(task.id),
    changes: await taskAuditChanges(orgId, task.id),
  };
}

export function isPermissionDenied(err: unknown): boolean {
  return (
    err instanceof Error &&
    ((err as { code?: string }).code === "PERMISSION_DENIED" ||
      err.name === "PermissionDeniedError" ||
      err.message.startsWith("Permission denied"))
  );
}

export const EDIT_DENIED_MESSAGE =
  "You can view this task but not change it.";

/**
 * Same rule as editing the task's fields (tasks.edit at the task's scope, on
 * a project seat that can write). Returns a typed refusal instead of throwing
 * so the drawer can say so; the denial is still audited by requirePermission.
 */
export async function taskEditRefusal(
  session: SessionPayload,
  task: Pick<Task, "id" | "project_id" | "assignee_id" | "ball_in_court_id">
) {
  await reloadSqlCollections(new Set(["project_members"]), { force: true });
  try {
    await requirePermission(session, "tasks.edit", {
      scopeNeeded: taskEditScopeNeeded(session, task),
      projectId: task.project_id,
      entityType: "task",
      entityId: task.id,
    });
    return null;
  } catch (err) {
    if (!isPermissionDenied(err)) throw err;
    return {
      ok: false as const,
      error: "permission" as const,
      message: EDIT_DENIED_MESSAGE,
    };
  }
}
