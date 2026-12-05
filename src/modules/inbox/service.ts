/**
 * Quick reply and Acknowledge on Inbox → Needs my input items (1.12.0).
 * No "server-only" marker so unit tests can load it. Every path reuses the
 * existing checks and is audited:
 *
 *   request   Quick reply = answer (status answered, the asker is told);
 *             Acknowledge = status acknowledged.
 *   mention   Quick reply = a comment on the task: a reply in the comment's
 *             thread, or a new comment for a mention in the task
 *             description (the comment form's project-seat rule). The
 *             mention is read and its author told. Acknowledge = read.
 *   ball      Quick reply = a comment on the task (the assignee is told);
 *             Acknowledge = seen until the task changes.
 *   approval  No quick reply (decide on the Approvals page);
 *             Acknowledge = seen until it escalates or falls overdue.
 *   deadline  Quick reply = a comment on the task (1.19.1);
 *             Acknowledge = seen until the deadline or the finish moves, or
 *             the deadline passes.
 */
import { listLocalUsers } from "@/lib/auth/local-users";
import { logAudit } from "@/lib/audit/log";
import type { SessionPayload } from "@/lib/auth/session";
import { hasPermission } from "@/lib/permissions/check";
import { canViewProject } from "@/lib/permissions/project-acl";
import { sessionRoleNames } from "@/lib/permissions/session-roles";
import { tzDateIso } from "@/lib/schedule/progress";
import { upsertInboxAck, type InboxAckItemType } from "@/modules/inbox/ack-store";
import {
  approvalAckStamp,
  ballAckStamp,
  deadlineAckStamp,
  selectDueApprovals,
  selectMyOpenTasks,
  type NeedsInputKind,
} from "@/modules/inbox/needs-input";
import { mentionTaskId, taskDeadlineEntry } from "@/modules/inbox/needs-input-server";
import { ANSWER_MAX } from "@/modules/input-requests/model";
import { moveRequest } from "@/modules/input-requests/service";
import { mentionHref } from "@/modules/mentions/source";
import { getMention, markMentionRead } from "@/modules/mentions/store";
import { resolveChannels } from "@/modules/notifications/rules";
import { markRead, pushNotification } from "@/modules/notifications/store";
import { getPO, listApprovals } from "@/modules/procurement/store";
import { postTaskComment } from "@/modules/tasks/comment-server";
import { getTask, type Task, type TaskComment } from "@/modules/tasks/store";

export const INBOX_ACTION_COLLECTIONS = [
  "projects",
  "project_members",
  "users",
  "tasks",
  "task_comments",
  "task_status_updates",
  "mentions",
  "notifications",
  "input_requests",
  "inbox_acks",
  "approvals",
  "purchase_orders",
  "contract_deadlines",
  "schedule_calendars",
] as const;

export type InboxRefusal = {
  ok: false;
  error: "invalid" | "not_found" | "permission" | "conflict" | "closed";
  message: string;
};

export type InboxActionResult =
  | { ok: true; kind: NeedsInputKind; id: string; comment?: TaskComment }
  | InboxRefusal;

function refuse(error: InboxRefusal["error"], message: string): InboxRefusal {
  return { ok: false as const, error, message };
}

function checkBody(body: string): string | InboxRefusal {
  const text = String(body ?? "").trim();
  if (!text) return refuse("invalid", "Write a reply.");
  if (text.length > ANSWER_MAX) {
    return refuse("invalid", `Keep the reply to ${ANSWER_MAX} characters.`);
  }
  return text;
}

/** One person's in-app (+ toast) notice about a comment on a task. */
function notifyAboutComment(input: {
  session: SessionPayload;
  userId: string | null | undefined;
  event_key: string;
  title: string;
  task: Pick<Task, "id" | "org_id" | "project_id">;
  comment: TaskComment;
}) {
  const userId = input.userId;
  if (!userId || userId === input.session.sub) return null;
  // Mentioned in the reply: processMentions has told them already.
  if (input.comment.mentions.includes(userId)) return null;
  const user = listLocalUsers().find((u) => u.id === userId);
  if (!user || user.status !== "active") return null;
  if (!canViewProject({ sub: user.id, role_name: user.role_name, role_id: user.role_id }, input.task.project_id)) {
    return null;
  }
  return pushNotification({
    org_id: input.task.org_id,
    user_id: user.id,
    title: input.title,
    body: input.comment.body,
    event_key: input.event_key,
    project_id: input.task.project_id,
    entity_type: "task_comment",
    entity_id: input.comment.id,
    href: mentionHref({
      source_type: "task_comment",
      source_id: input.comment.id,
      project_id: input.task.project_id,
      parent_id: input.task.id,
    }),
    channels: resolveChannels(input.event_key, user.id),
  });
}

async function acknowledge(
  session: SessionPayload,
  itemType: InboxAckItemType,
  itemId: string,
  stamp: string,
  label: string,
  projectId: string | null,
  via: "acknowledge" | "reply"
) {
  const { ack, changed } = upsertInboxAck({
    org_id: session.org_id,
    user_id: session.sub,
    item_type: itemType,
    item_id: itemId,
    stamp,
  });
  if (!changed) return;
  await logAudit({
    session,
    org_id: session.org_id,
    action: "acknowledged",
    entity_type: "inbox_ack",
    entity_id: ack.id,
    entity_label: label,
    project_id: projectId,
    after_data: { item_type: itemType, item_id: itemId, stamp, via },
  });
}

/** An approval in this person's Needs my input right now, or null. */
function myDueApproval(session: SessionPayload, approvalId: string, nowMs: number) {
  const a = listApprovals().find((x) => x.id === approvalId);
  if (!a) return null;
  if (!selectDueApprovals([a], sessionRoleNames(session), nowMs).length) return null;
  if (!hasPermission(session, "procurement.approve", { amount: a.amount_base })) return null;
  const po = getPO(a.entity_id);
  if (!po || !canViewProject(session, po.project_id)) return null;
  return { approval: a, po };
}

/** Ball-in-court task explicitly with this person, on a project they can open. */
function myBallTask(session: SessionPayload, taskId: string) {
  const task = getTask(taskId);
  if (!task || task.ball_in_court_id !== session.sub) return null;
  if (!canViewProject(session, task.project_id)) return null;
  return task;
}

/**
 * This person's open task whose deadline is in their Needs my input right
 * now, with the acknowledgement stamp, or null.
 */
function myDeadlineTask(session: SessionPayload, taskId: string, todayIso: string) {
  const task = getTask(taskId);
  if (!task || !selectMyOpenTasks([task], session.sub).length) return null;
  if (!canViewProject(session, task.project_id)) return null;
  const entry = taskDeadlineEntry(task, todayIso);
  if (!entry) return null;
  return {
    task,
    stamp: deadlineAckStamp(entry.deadline.date, entry.window.due, task.end_date),
  };
}

export async function quickReply(
  session: SessionPayload,
  input: { kind: NeedsInputKind; id: string; body: string }
): Promise<InboxActionResult> {
  const body = checkBody(input.body);
  if (typeof body !== "string") return body;

  switch (input.kind) {
    case "request": {
      const res = await moveRequest(session, input.id, "answer", body);
      return res.ok ? { ok: true as const, kind: "request", id: input.id } : refuse(res.error, res.message);
    }
    case "mention": {
      const m = getMention(input.id);
      if (!m || m.mentioned_user_id !== session.sub) {
        return refuse("not_found", "That mention is no longer there.");
      }
      const taskId = mentionTaskId(m);
      const task = taskId ? getTask(taskId) : null;
      if (!task) {
        return refuse("invalid", "Open it to reply where it was written.");
      }
      if (!canViewProject(session, task.project_id)) {
        return refuse("permission", "You can no longer open this project.");
      }
      const res = await postTaskComment(
        session,
        task,
        body,
        m.source_type === "task_comment" ? m.source_id : null
      );
      if (!res.ok) return refuse(res.error, res.message);
      markMentionRead(m.id, session.sub);
      if (m.notification_id) markRead(m.notification_id, session.sub);
      notifyAboutComment({
        session,
        userId: m.author_id,
        event_key: "mention.replied",
        title: `${session.full_name} replied to you on “${task.title}”`,
        task,
        comment: res.comment,
      });
      await logAudit({
        session,
        org_id: session.org_id,
        action: "replied",
        entity_type: "mention",
        entity_id: m.id,
        entity_label: task.title,
        project_id: task.project_id,
        after_data: { comment_id: res.comment.id, task_id: task.id, read: true },
      });
      return { ok: true as const, kind: "mention", id: m.id, comment: res.comment };
    }
    case "ball": {
      const task = myBallTask(session, input.id);
      if (!task) return refuse("closed", "The ball is no longer in your court.");
      const res = await postTaskComment(session, task, body, null);
      if (!res.ok) return refuse(res.error, res.message);
      notifyAboutComment({
        session,
        userId: task.assignee_id,
        event_key: "ball_in_court.replied",
        title: `${session.full_name} commented on “${task.title}”`,
        task,
        comment: res.comment,
      });
      await acknowledge(session, "task", task.id, ballAckStamp(task), task.title, task.project_id, "reply");
      return { ok: true as const, kind: "ball", id: task.id, comment: res.comment };
    }
    case "deadline": {
      const found = myDeadlineTask(session, input.id, tzDateIso());
      if (!found) return refuse("closed", "This deadline no longer needs you.");
      const { task, stamp } = found;
      const res = await postTaskComment(session, task, body, null);
      if (!res.ok) return refuse(res.error, res.message);
      await acknowledge(session, "task_deadline", task.id, stamp, task.title, task.project_id, "reply");
      return { ok: true as const, kind: "deadline", id: task.id, comment: res.comment };
    }
    case "approval":
      return refuse("invalid", "Approve or reject it on the Approvals page.");
    default:
      return refuse("invalid", "Unknown item.");
  }
}

export async function acknowledgeItem(
  session: SessionPayload,
  input: { kind: NeedsInputKind; id: string },
  nowMs: number = Date.now()
): Promise<InboxActionResult> {
  switch (input.kind) {
    case "request": {
      const res = await moveRequest(session, input.id, "acknowledge");
      return res.ok ? { ok: true as const, kind: "request", id: input.id } : refuse(res.error, res.message);
    }
    case "mention": {
      const before = getMention(input.id);
      if (!before || before.mentioned_user_id !== session.sub) {
        return refuse("not_found", "That mention is no longer there.");
      }
      const wasUnread = !before.read_at;
      const m = markMentionRead(before.id, session.sub)!;
      if (m.notification_id) markRead(m.notification_id, session.sub);
      if (wasUnread) {
        await logAudit({
          session,
          org_id: session.org_id,
          action: "acknowledged",
          entity_type: "mention",
          entity_id: m.id,
          entity_label: m.source_label,
          project_id: m.project_id,
          before_data: { read_at: null },
          after_data: { read_at: m.read_at },
          changed_fields: ["read_at"],
        });
      }
      return { ok: true as const, kind: "mention", id: m.id };
    }
    case "approval": {
      const found = myDueApproval(session, input.id, nowMs);
      if (!found) return refuse("closed", "This approval is no longer waiting on you.");
      await acknowledge(
        session,
        "approval",
        found.approval.id,
        approvalAckStamp(found.approval, nowMs),
        found.po.number ?? "Purchase order",
        found.po.project_id,
        "acknowledge"
      );
      return { ok: true as const, kind: "approval", id: found.approval.id };
    }
    case "ball": {
      const task = myBallTask(session, input.id);
      if (!task) return refuse("closed", "The ball is no longer in your court.");
      await acknowledge(session, "task", task.id, ballAckStamp(task), task.title, task.project_id, "acknowledge");
      return { ok: true as const, kind: "ball", id: task.id };
    }
    case "deadline": {
      const found = myDeadlineTask(session, input.id, tzDateIso(new Date(nowMs)));
      if (!found) return refuse("closed", "This deadline no longer needs you.");
      const { task, stamp } = found;
      await acknowledge(session, "task_deadline", task.id, stamp, task.title, task.project_id, "acknowledge");
      return { ok: true as const, kind: "deadline", id: task.id };
    }
    default:
      return refuse("invalid", "Unknown item.");
  }
}
