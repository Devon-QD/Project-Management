/**
 * Server helpers for the task activity timeline (no "server-only" marker so
 * the task actions' unit tests can load it; it reads the audit table and
 * the persistence layer, so a client import fails the build anyway).
 */
import { logAudit } from "@/lib/audit/log";
import { listEntityAudit } from "@/lib/audit/query";
import type { SessionPayload } from "@/lib/auth/session";
import { emitEvent } from "@/lib/events/emit";
import { queueTalk } from "@/lib/live/talk";
import { CONFLICT_MESSAGE } from "@/lib/live/types";
import { requirePermission } from "@/lib/permissions/check";
import { taskEditScopeNeeded } from "@/lib/permissions/scope";
import { reloadSqlCollections } from "@/lib/persistence/sync";
import { listTaskInputRequests } from "@/modules/input-requests/store";
import {
  PULSE_LABEL,
  describeTaskAudit,
  pulseSetsAtRisk,
  type TaskActivity,
  type TaskPulse,
  type TimelineChange,
} from "@/modules/tasks/activity";
import {
  addStatusUpdate,
  getTaskTitle,
  listComments,
  listDateChanges,
  listStatusUpdates,
  listTaskStatusEvents,
  updateTask,
  type Task,
  type TaskStatusUpdate,
} from "@/modules/tasks/store";

/** Collections the activity timeline reads (SQL is the source of truth). */
export const ACTIVITY_COLLECTIONS = [
  "tasks",
  "task_comments",
  "task_date_changes",
  "task_status_events",
  "task_status_updates",
  "input_requests",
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
    inputRequests: listTaskInputRequests(task.id),
    changes: await taskAuditChanges(orgId, task.id),
  };
}

/**
 * Post a status pulse on `before` (the live task row, edit rights already
 * checked): At risk / Blocked turn `tasks.at_risk` on and On track turns it
 * off (see activity.ts), version checked; audited and announced. Shared by
 * the pulse composer and blocking input requests (1.12.0). The caller
 * flushes.
 */
export async function applyStatusPulse(
  session: SessionPayload,
  before: Task,
  version: number,
  pulse: TaskPulse,
  summary: string,
  opts: { inputRequestId?: string } = {}
): Promise<
  | { ok: true; update: TaskStatusUpdate; task: Task }
  | {
      ok: false;
      error: "conflict" | "not_found";
      message: string;
      task?: Task;
    }
> {
  const wantFlag = pulseSetsAtRisk(pulse);
  // `before` is the live row: read what the audit needs before updateTask.
  const prevFlag = before.at_risk ?? null;
  const hadFlag = prevFlag === true;
  let task = before;
  if (hadFlag !== wantFlag) {
    const result = updateTask(before.id, { at_risk: wantFlag }, version, {
      actor: { id: session.sub, name: session.full_name },
    });
    if (!result.ok) {
      return {
        ok: false as const,
        error: result.error === "conflict" ? ("conflict" as const) : ("not_found" as const),
        message:
          result.error === "conflict" ? CONFLICT_MESSAGE : "Task not found.",
        task: result.task,
      };
    }
    task = result.task;
    await logAudit({
      session,
      org_id: session.org_id,
      action: "status_pulse",
      entity_type: "task",
      entity_id: task.id,
      entity_label: task.title,
      project_id: task.project_id,
      before_data: { at_risk: prevFlag },
      after_data: { at_risk: wantFlag, pulse },
      changed_fields: ["at_risk"],
    });
  }

  const update = addStatusUpdate({
    task,
    pulse,
    summary,
    author: { id: session.sub, name: session.full_name },
  });
  await logAudit({
    session,
    org_id: session.org_id,
    action: "create",
    entity_type: "task_status_update",
    entity_id: update.id,
    entity_label: `${PULSE_LABEL[pulse]}: ${task.title}`,
    project_id: task.project_id,
    after_data: {
      task_id: task.id,
      pulse,
      summary,
      ...(opts.inputRequestId ? { input_request_id: opts.inputRequestId } : {}),
    },
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "task.status_pulse",
    entity_type: "task",
    entity_id: task.id,
    project_id: task.project_id,
    payload: {
      update_id: update.id,
      pulse,
      at_risk: wantFlag,
      at_risk_changed: hadFlag !== wantFlag,
      ...(opts.inputRequestId ? { input_request_id: opts.inputRequestId } : {}),
    },
  });
  // Anyone with the task open sees the pulse when it is saved (1.20.0).
  queueTalk({
    kind: "pulse",
    scope: "task",
    orgId: session.org_id,
    projectId: task.project_id,
    taskId: task.id,
    entityId: update.id,
    actorId: session.sub,
    userIds: [],
  });
  return { ok: true as const, update, task };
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
