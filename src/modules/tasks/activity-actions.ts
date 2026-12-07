"use server";

import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import { emitEvent } from "@/lib/events/emit";
import { requirePermission } from "@/lib/permissions/check";
import {
  flushPersistence,
  reloadSqlCollections,
} from "@/lib/persistence/sync";
import { requireSession } from "@/modules/auth/actions";
import {
  PULSE_SUMMARY_MAX,
  TASK_PULSES,
  type TaskActivity,
} from "@/modules/tasks/activity";
import {
  ACTIVITY_COLLECTIONS,
  applyHealthChange,
  loadTaskActivity,
  taskEditRefusal,
} from "@/modules/tasks/activity-server";
import {
  getComment,
  getTask,
  setCommentPinned,
} from "@/modules/tasks/store";

/** Comments, replies, pulses, date moves, status changes and audited edits. */
export async function getTaskActivityAction(
  taskId: string
): Promise<TaskActivity | null> {
  const session = await requireSession();
  // Fetched the moment a comment or request lands (1.20.0): check Postgres
  // even inside the 250 ms window, or another worker's row is missed.
  await reloadSqlCollections(new Set(ACTIVITY_COLLECTIONS), { force: true });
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

/** A day, or "" / null for none (an emptied date box). */
const optionalDay = z
  .string()
  .regex(/^(\d{4}-\d{2}-\d{2})?$/, "Use YYYY-MM-DD")
  .nullable()
  .optional();

const pulseSchema = z.object({
  taskId: z.string().uuid(),
  version: z.number().int().nonnegative(),
  pulse: z.enum(TASK_PULSES),
  summary: z
    .string()
    .trim()
    .min(1, "Write a short note.")
    .max(PULSE_SUMMARY_MAX, `Keep the note to ${PULSE_SUMMARY_MAX} characters.`),
  /** Opening an episode: the day it started (default today). */
  since: optionalDay,
  /** Opening: back on track by (required); later: a new date. */
  target: optionalDay,
  /** On track picked from the Status list: To do or In progress. */
  status: z.enum(["todo", "in_progress"]).nullable().optional(),
});

/**
 * Health (1.46.0, was "Post a status pulse"): At risk / Blocked open or
 * update the task's episode (note, since, back-on-track date); On track
 * ends it. The at-risk flag and the Blocked status follow, version
 * checked, so a stale panel gets the usual conflict instead of overwriting.
 */
export async function postStatusPulseAction(input: {
  taskId: string;
  version: number;
  pulse: string;
  summary: string;
  since?: string | null;
  target?: string | null;
  status?: string | null;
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
  const { taskId, version, pulse, summary, since, target, status } = parsed.data;
  await reloadSqlCollections(
    new Set(["tasks", "task_status_updates", "task_risk_episodes", "task_status_events"]),
    { force: true }
  );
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

  const res = await applyHealthChange(session, before, version, {
    pulse,
    summary,
    since: since ?? null,
    ...(target !== undefined ? { target } : {}),
    status: status ?? null,
  });
  if (!res.ok) return res;
  await flushPersistence(null);
  return {
    ok: true as const,
    update: res.update,
    task: res.task,
    episode: res.episode,
  };
}
