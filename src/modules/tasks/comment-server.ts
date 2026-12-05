/**
 * Posting a task comment or reply (no "server-only" marker so unit tests can
 * load it; it writes the audit log and notifies mentions, so a client import
 * fails the build anyway). Shared by the drawer's comment form
 * (addCommentAction) and the inbox's Quick reply (1.12.0).
 */
import { logAudit } from "@/lib/audit/log";
import type { SessionPayload } from "@/lib/auth/session";
import { emitEvent } from "@/lib/events/emit";
import { queueTalk } from "@/lib/live/talk";
import { canWriteProject } from "@/lib/permissions/project-acl";
import { processMentions } from "@/modules/mentions/service";
import { threadRootId } from "@/modules/tasks/activity";
import {
  addComment,
  getComment,
  listComments,
  type Task,
  type TaskComment,
} from "@/modules/tasks/store";

export const COMMENT_READ_ONLY_MESSAGE = "Comments are read-only for viewers.";

export type PostCommentResult =
  | { ok: true; comment: TaskComment }
  | { ok: false; error: "permission" | "invalid"; message: string };

/**
 * Add a comment (or a reply when `parentId` is set) as `session`: project
 * seat that can write, replies one level deep, audited, `task.commented`
 * emitted and @mentions notified. The caller reloads and flushes.
 */
export async function postTaskComment(
  session: SessionPayload,
  task: Pick<Task, "id" | "title" | "project_id">,
  body: string,
  parentCommentId: string | null
): Promise<PostCommentResult> {
  // Commenting follows the project seat (Member/PM), not scoped tasks.edit.
  // Site Staff own-scope still applies to field edits via requireTaskEdit.
  if (!canWriteProject(session, task.project_id)) {
    return {
      ok: false as const,
      error: "permission",
      message: COMMENT_READ_ONLY_MESSAGE,
    };
  }

  // Replies are one level deep: answering a reply joins the same thread.
  let parentId: string | null = null;
  if (parentCommentId) {
    const parent = getComment(parentCommentId);
    if (!parent || parent.task_id !== task.id) {
      return {
        ok: false as const,
        error: "invalid",
        message: "The comment you replied to is not on this task.",
      };
    }
    parentId = threadRootId(listComments(task.id), parent.id);
  }

  const comment = addComment({
    task_id: task.id,
    author_id: session.sub,
    author_name: session.full_name,
    body,
    parent_id: parentId,
  });

  await logAudit({
    session,
    org_id: session.org_id,
    action: parentId ? "reply" : "create",
    entity_type: "task_comment",
    entity_id: comment.id,
    entity_label: task.title,
    project_id: task.project_id,
    after_data: {
      task_id: task.id,
      parent_id: parentId,
      mentions: comment.mentions,
    },
  });

  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "task.commented",
    entity_type: "task",
    entity_id: task.id,
    project_id: task.project_id,
    payload: { mentions: comment.mentions, parent_id: parentId },
  });
  await processMentions({
    session,
    source_type: "task_comment",
    source_id: comment.id,
    source_label: task.title,
    text: comment.body,
    project_id: task.project_id,
    parent_type: "task",
    parent_id: task.id,
  });
  // Anyone with this task open sees it the moment it is saved (1.20.0).
  queueTalk({
    kind: parentId ? "reply" : "comment",
    scope: "task",
    orgId: session.org_id,
    projectId: task.project_id,
    taskId: task.id,
    entityId: comment.id,
    actorId: session.sub,
    userIds: [...(comment.mentions ?? [])],
  });
  return { ok: true as const, comment };
}
