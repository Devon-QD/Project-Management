"use server";

import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import { emitEvent } from "@/lib/events/emit";
import { CONFLICT_MESSAGE } from "@/lib/live/types";
import { requirePermission } from "@/lib/permissions/check";
import {
  flushPersistence,
  reloadSqlCollections,
} from "@/lib/persistence/sync";
import { requireSession } from "@/modules/auth/actions";
import {
  PULSE_LABEL,
  PULSE_SUMMARY_MAX,
  TASK_PULSES,
  pulseSetsAtRisk,
  type TaskActivity,
} from "@/modules/tasks/activity";
import {
  ACTIVITY_COLLECTIONS,
  loadTaskActivity,
  taskEditRefusal,
} from "@/modules/tasks/activity-server";
import {
  addStatusUpdate,
  getComment,
  getTask,
  setCommentPinned,
  updateTask,
} from "@/modules/tasks/store";

/** Comments, replies, pulses, date moves, status changes and audited edits. */
export async function getTaskActivityAction(
  taskId: string
): Promise<TaskActivity | null> {
  const session = await requireSession();
  await reloadSqlCollections(new Set(ACTIVITY_COLLECTIONS));
  const task = getTask(String(taskId ?? ""));
  if (!task) return null;
  await requirePermission(session, "tasks.view", {
    projectId: task.project_id,
  });
  return loadTaskActivity(session.org_id, task);
}

const pinSchema = z.object({
  commentId: z.string().uuid(),
  pinned: z.boolean(),
});

/**
 * Pin a comment (or reply) as a key decision, or unpin it. Needs edit rights
 * on the task; audited on the comment and announced as a task event.
 */
export async function setCommentPinnedAction(input: {
  commentId: string;
  pinned: boolean;
}) {
  const session = await requireSession();
  const parsed = pinSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false as const,
      error: "invalid" as const,
      message: "Invalid comment.",
    };
  }
  const { commentId, pinned } = parsed.data;
  await reloadSqlCollections(new Set(["tasks", "task_comments"]), {
    force: true,
  });
  const comment = getComment(commentId);
  const task = comment ? getTask(comment.task_id) : null;
  if (!comment || !task) {
    return {
      ok: false as const,
      error: "not_found" as const,
      message: "That comment is no longer there.",
    };
  }
  const refusal = await taskEditRefusal(session, task);
  if (refusal) return refusal;

  const res = setCommentPinned(commentId, pinned, {
    id: session.sub,
    name: session.full_name,
  });
  if (!res) {
    return {
      ok: false as const,
      error: "not_found" as const,
      message: "That comment is no longer there.",
    };
  }
  if (!res.changed) {
    return { ok: true as const, comment: res.comment, unchanged: true as const };
  }
  await logAudit({
    session,
    org_id: session.org_id,
    action: pinned ? "pinned" : "unpinned",
    entity_type: "task_comment",
    entity_id: res.comment.id,
    entity_label: task.title,
    project_id: task.project_id,
    before_data: { pinned: !pinned },
    after_data: {
      pinned,
      task_id: task.id,
      pinned_at: res.comment.pinned_at ?? null,
    },
    changed_fields: ["pinned_at", "pinned_by", "pinned_by_name"],
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: pinned ? "task.decision_pinned" : "task.decision_unpinned",
    entity_type: "task",
    entity_id: task.id,
    project_id: task.project_id,
    payload: { comment_id: res.comment.id },
  });
  await flushPersistence(null);
  return { ok: true as const, comment: res.comment };
}

const pulseSchema = z.object({
  taskId: z.string().uuid(),
  version: z.number().int().nonnegative(),
  pulse: z.enum(TASK_PULSES),
  summary: z
    .string()
    .trim()
    .min(1, "Write a short summary.")
    .max(
      PULSE_SUMMARY_MAX,
      `Keep the summary to ${PULSE_SUMMARY_MAX} characters.`
    ),
});

/**
 * Post a status pulse. At risk / Blocked turn `tasks.at_risk` on and On track
 * turns it off (one meaning, see activity.ts); the flag change uses the task
 * version, so a stale drawer gets the usual conflict instead of overwriting.
 */
export async function postStatusPulseAction(input: {
  taskId: string;
  version: number;
  pulse: string;
  summary: string;
}) {
  const session = await requireSession();
  const parsed = pulseSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false as const,
      error: "invalid" as const,
      message: parsed.error.issues[0]?.message ?? "Invalid status pulse.",
    };
  }
  const { taskId, version, pulse, summary } = parsed.data;
  await reloadSqlCollections(new Set(["tasks", "task_status_updates"]), {
    force: true,
  });
  const before = getTask(taskId);
  if (!before) {
    return {
      ok: false as const,
      error: "not_found" as const,
      message: "Task not found.",
    };
  }
  const refusal = await taskEditRefusal(session, before);
  if (refusal) return refusal;

  const wantFlag = pulseSetsAtRisk(pulse);
  // `before` is the live row: read what the audit needs before updateTask.
  const prevFlag = before.at_risk ?? null;
  const hadFlag = prevFlag === true;
  let task = before;
  if (hadFlag !== wantFlag) {
    const result = updateTask(taskId, { at_risk: wantFlag }, version, {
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
    after_data: { task_id: task.id, pulse, summary },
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
    },
  });
  await flushPersistence(null);
  return { ok: true as const, update, task };
}
