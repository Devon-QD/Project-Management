"use server";

import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import { emitEvent } from "@/lib/events/emit";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import {
  addComment,
  getTask,
  listComments,
  listTasks,
  updateTask,
  type TaskStatus,
} from "@/modules/tasks/store";
import { notifyTaskUpdated } from "@/modules/notifications/engine";

export async function listProjectTasksAction(projectId: string) {
  const session = await requireSession();
  await requirePermission(session, "tasks.view");
  return listTasks(projectId);
}

export async function getTaskDrawerAction(taskId: string) {
  const session = await requireSession();
  await requirePermission(session, "tasks.view");
  const task = getTask(taskId);
  if (!task) return null;
  return { task, comments: listComments(taskId) };
}

export async function updateTaskAction(input: {
  taskId: string;
  version: number;
  status?: TaskStatus;
  progress?: number;
  title?: string;
  description?: string;
  checklist?: { id: string; text: string; done: boolean }[];
}) {
  const session = await requireSession();
  await requirePermission(session, "tasks.edit");

  const before = getTask(input.taskId);
  if (!before) return { ok: false as const, error: "not_found" };

  const result = updateTask(
    input.taskId,
    {
      status: input.status,
      progress: input.progress,
      title: input.title,
      description: input.description,
      checklist: input.checklist,
    },
    input.version
  );

  if (!result.ok) {
    if (result.error === "conflict") {
      return {
        ok: false as const,
        error: "conflict",
        message: "Someone else edited this task. Reload to continue.",
        task: result.task,
      };
    }
    return { ok: false as const, error: result.error };
  }

  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "task",
    entity_id: result.task.id,
    entity_label: result.task.title,
    project_id: result.task.project_id,
    before_data: before,
    after_data: result.task,
    changed_fields: Object.keys(input).filter((k) => k !== "taskId" && k !== "version"),
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "task.updated",
    entity_type: "task",
    entity_id: result.task.id,
    project_id: result.task.project_id,
    payload: { status: result.task.status, progress: result.task.progress },
  });
  await notifyTaskUpdated({
    org_id: session.org_id,
    project_id: result.task.project_id,
    task: result.task,
    actor: session,
  });

  return { ok: true as const, task: result.task };
}

export async function addCommentAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "tasks.edit");
  const parsed = z
    .object({
      task_id: z.string().uuid(),
      body: z.string().min(1).max(4000),
    })
    .safeParse({
      task_id: String(formData.get("task_id") ?? ""),
      body: String(formData.get("body") ?? ""),
    });
  if (!parsed.success) {
    return { ok: false as const, error: "Invalid comment" };
  }
  const task = getTask(parsed.data.task_id);
  if (!task) return { ok: false as const, error: "not_found" };

  const comment = addComment({
    task_id: task.id,
    author_id: session.sub,
    author_name: session.full_name,
    body: parsed.data.body,
  });

  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "task.commented",
    entity_type: "task",
    entity_id: task.id,
    project_id: task.project_id,
    payload: { mentions: comment.mentions },
  });

  return { ok: true as const, comment };
}
