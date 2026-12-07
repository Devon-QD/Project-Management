/**
 * Server side of "Flag blocker / Request input" (1.12.0). No "server-only"
 * marker so unit tests can load it; it writes the audit log, notifications
 * and task pulses, so a client import fails the build anyway.
 *
 * Permissions (the existing checks, nothing new):
 *   - raise a request: tasks.view on the project and a project seat that can
 *     write (the same rule as commenting);
 *   - the Blocked pulse of a blocking request: edit rights on the task (the
 *     pulse composer's rule); without them the request is still raised;
 *   - answer / acknowledge: the person asked, who can still open the project;
 *   - cancel: the asker, or someone with tasks.manage on the project.
 */
import { listLocalUsers } from "@/lib/auth/local-users";
import { logAudit } from "@/lib/audit/log";
import type { SessionPayload } from "@/lib/auth/session";
import { queueEmail } from "@/lib/email/send";
import { emitEvent } from "@/lib/events/emit";
import { publicAppUrl } from "@/lib/install/config";
import { queueTalk } from "@/lib/live/talk";
import { hasPermission, requirePermission } from "@/lib/permissions/check";
import { canViewProject, canWriteProject } from "@/lib/permissions/project-acl";
import { tzDateIso } from "@/lib/schedule/progress";
import {
  ANSWER_MAX,
  QUESTION_MAX,
  blockedPulseSummary,
  inputRequestHref,
  inputRequestMoveRefusal,
  type InputRequest,
  type InputRequestMove,
} from "@/modules/input-requests/model";
import {
  addInputRequest,
  getInputRequest,
  linkInputRequest,
  moveInputRequest,
} from "@/modules/input-requests/store";
import { mentionableUserIdsForProject } from "@/modules/mentions/scope";
import { resolveChannels } from "@/modules/notifications/rules";
import { markRead, pushNotification } from "@/modules/notifications/store";
import {
  applyStatusPulse,
  isPermissionDenied,
  taskEditRefusal,
} from "@/modules/tasks/activity-server";
import {
  getTask,
  type Task,
  type TaskStatusUpdate,
} from "@/modules/tasks/store";

/** What a request action reads (SQL is the source of truth). */
export const INPUT_REQUEST_COLLECTIONS = [
  "tasks",
  "input_requests",
  "task_status_updates",
  "task_risk_episodes",
  "notifications",
  "project_members",
  "users",
] as const;

export type RequestRefusal = {
  ok: false;
  error: "invalid" | "not_found" | "permission" | "conflict" | "closed";
  message: string;
  task?: Task;
};

function refuse(
  error: RequestRefusal["error"],
  message: string,
  task?: Task
): RequestRefusal {
  return { ok: false as const, error, message, ...(task ? { task } : {}) };
}

function escapeHtml(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** In-app (+ toast / email when the rule and prefs allow) for one person. */
async function notifyPerson(input: {
  session: SessionPayload;
  userId: string;
  event_key: string;
  title: string;
  body: string;
  request: InputRequest;
}) {
  if (!input.userId || input.userId === input.session.sub) return null;
  const user = listLocalUsers().find((u) => u.id === input.userId);
  if (!user || user.status !== "active") return null;
  const href = inputRequestHref(input.request);
  const channels = resolveChannels(input.event_key, user.id);
  const row = pushNotification({
    org_id: input.request.org_id,
    user_id: user.id,
    title: input.title,
    body: input.body,
    event_key: input.event_key,
    project_id: input.request.project_id,
    entity_type: "task",
    entity_id: input.request.task_id,
    href,
    channels,
  });
  if (channels.includes("email") && user.email) {
    const base = publicAppUrl();
    await queueEmail({
      org_id: input.request.org_id,
      to_email: user.email,
      to_name: user.full_name,
      subject: `[EdgeProjects] ${input.title}`,
      html: `<p>${escapeHtml(input.title)}</p><blockquote>${escapeHtml(input.body)}</blockquote><p><a href="${escapeHtml(base + href)}">Open in EdgeProjects</a></p>`,
      template_key: input.event_key.replace(/\./g, "_"),
      meta: { input_request_id: input.request.id, href },
    });
  }
  return row;
}

/**
 * Anyone with the task open sees the request (or its answer) the moment it
 * is saved; the asker's and the addressee's Needs my input follow (1.20.0).
 */
function announceRequest(
  session: SessionPayload,
  request: InputRequest,
  kind: "request" | "answer"
) {
  queueTalk({
    kind,
    scope: "task",
    orgId: request.org_id,
    projectId: request.project_id,
    taskId: request.task_id,
    entityId: request.id,
    actorId: session.sub,
    userIds: [request.from_user_id, request.to_user_id],
  });
}

/** Can view the project? Typed refusal instead of a throw (still audited). */
async function viewRefusal(session: SessionPayload, task: Task) {
  try {
    await requirePermission(session, "tasks.view", {
      projectId: task.project_id,
      entityType: "task",
      entityId: task.id,
    });
    return null;
  } catch (err) {
    if (!isPermissionDenied(err)) throw err;
    return refuse("permission", "You can no longer open this project.");
  }
}

export type CreateInputRequestInput = {
  taskId: string;
  /** The drawer's task version (a Blocked pulse may flag the task). */
  version: number;
  toUserId: string;
  question: string;
  /** YYYY-MM-DD, today or later (Trinidad and Tobago). */
  deadline: string;
  blocking: boolean;
};

export type CreateInputRequestResult =
  | {
      ok: true;
      request: InputRequest;
      task: Task;
      pulse: TaskStatusUpdate | null;
      /** Why a blocking request posted no Blocked pulse. */
      pulseNote: string | null;
    }
  | RequestRefusal;

/** Raise a request (and, for a blocker, post the Blocked pulse). The caller reloads and flushes. */
export async function createInputRequest(
  session: SessionPayload,
  input: CreateInputRequestInput,
  todayIso: string = tzDateIso()
): Promise<CreateInputRequestResult> {
  const question = String(input.question ?? "").trim();
  if (!question) return refuse("invalid", "Write a short question.");
  if (question.length > QUESTION_MAX) {
    return refuse("invalid", `Keep the question to ${QUESTION_MAX} characters.`);
  }
  const deadline = String(input.deadline ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(deadline) || Number.isNaN(Date.parse(deadline))) {
    return refuse("invalid", "Pick a deadline.");
  }
  if (deadline < todayIso) return refuse("invalid", "The deadline cannot be in the past.");

  const task = getTask(String(input.taskId ?? ""));
  if (!task) return refuse("not_found", "Task not found.");
  const denied = await viewRefusal(session, task);
  if (denied) return denied;
  if (!canWriteProject(session, task.project_id)) {
    return refuse("permission", "Viewers cannot raise requests on this project.");
  }

  const toId = String(input.toUserId ?? "");
  if (!toId || toId === session.sub) {
    return refuse("invalid", "Pick another project member to ask.");
  }
  const to = listLocalUsers().find(
    (u) => u.id === toId && u.org_id === session.org_id && u.status === "active"
  );
  const onProject = new Set(mentionableUserIdsForProject(task.project_id, session.org_id));
  if (
    !to ||
    !onProject.has(to.id) ||
    !canViewProject({ sub: to.id, role_name: to.role_name, role_id: to.role_id }, task.project_id)
  ) {
    return refuse("invalid", "That person is not on this project.");
  }

  const id = crypto.randomUUID();
  let pulse: TaskStatusUpdate | null = null;
  let pulseNote: string | null = null;
  let current = task;
  if (input.blocking) {
    const cannotEdit = await taskEditRefusal(session, task);
    if (cannotEdit) {
      pulseNote = "No Blocked pulse was posted: you can view this task but not change it.";
    } else {
      const res = await applyStatusPulse(
        session,
        task,
        Number(input.version),
        "blocked",
        blockedPulseSummary(to.full_name, question),
        { inputRequestId: id, target: deadline }
      );
      if (!res.ok) return refuse(res.error, res.message, res.task);
      pulse = res.update;
      current = res.task;
    }
  }

  const request = addInputRequest({
    id,
    task: current,
    from: { id: session.sub, name: session.full_name },
    to: { id: to.id, name: to.full_name },
    question,
    deadline,
    blocking: input.blocking === true,
  });
  if (pulse) linkInputRequest(request.id, { pulse_id: pulse.id });

  const notice = await notifyPerson({
    session,
    userId: to.id,
    event_key: "input_request.created",
    title: request.blocking
      ? `${session.full_name} is blocked on “${current.title}” until you answer`
      : `${session.full_name} needs your input on “${current.title}”`,
    body: question,
    request,
  });
  if (notice) linkInputRequest(request.id, { notification_id: notice.id });

  await logAudit({
    session,
    org_id: session.org_id,
    action: "create",
    entity_type: "input_request",
    entity_id: request.id,
    entity_label: current.title,
    project_id: current.project_id,
    after_data: {
      task_id: current.id,
      to_user_id: to.id,
      to_name: to.full_name,
      question,
      deadline,
      blocking: request.blocking,
      pulse_id: pulse?.id ?? null,
    },
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "input_request.created",
    entity_type: "task",
    entity_id: current.id,
    project_id: current.project_id,
    payload: {
      input_request_id: request.id,
      to_user_id: to.id,
      blocking: request.blocking,
      deadline,
    },
  });
  announceRequest(session, request, "request");
  return {
    ok: true as const,
    request: getInputRequest(request.id) ?? request,
    task: current,
    pulse,
    pulseNote,
  };
}

const MOVE_ACTION: Record<InputRequestMove, string> = {
  answer: "answered",
  acknowledge: "acknowledged",
  cancel: "cancelled",
};

export type MoveInputRequestResult =
  | { ok: true; request: InputRequest }
  | RequestRefusal;

/**
 * Answer, acknowledge or cancel an open request. Tells the other side,
 * clears the addressee's "needs your input" notice once they have dealt
 * with it, audits and emits. The caller reloads and flushes.
 */
export async function moveRequest(
  session: SessionPayload,
  requestId: string,
  move: InputRequestMove,
  answerText?: string
): Promise<MoveInputRequestResult> {
  const before = getInputRequest(String(requestId ?? ""));
  if (!before || before.org_id !== session.org_id) {
    return refuse("not_found", "That request is no longer there.");
  }
  const task = getTask(before.task_id);
  if (!task) return refuse("not_found", "The task for this request is gone.");
  const denied = await viewRefusal(session, task);
  if (denied) return denied;
  const canManage =
    move === "cancel" &&
    hasPermission(session, "tasks.manage", { projectId: task.project_id });
  const why = inputRequestMoveRefusal(before, move, session.sub, canManage);
  if (why) {
    return refuse(before.status === "open" ? "permission" : "closed", why);
  }
  let answer: string | undefined;
  if (move === "answer") {
    answer = String(answerText ?? "").trim();
    if (!answer) return refuse("invalid", "Write an answer.");
    if (answer.length > ANSWER_MAX) {
      return refuse("invalid", `Keep the answer to ${ANSWER_MAX} characters.`);
    }
  }

  const request = moveInputRequest(before.id, move, {
    answer,
    actorName: session.full_name,
  });
  if (!request) return refuse("not_found", "That request is no longer there.");

  // The addressee has dealt with it: their notice is read.
  if (move !== "cancel" && request.notification_id) {
    markRead(request.notification_id, request.to_user_id);
  }

  if (move === "answer") {
    await notifyPerson({
      session,
      userId: request.from_user_id,
      event_key: "input_request.answered",
      title: `${session.full_name} answered your question on “${task.title}”`,
      body: request.blocking
        ? `${answer} — post an On track pulse when the task can move again.`
        : (answer ?? ""),
      request,
    });
  } else if (move === "acknowledge") {
    await notifyPerson({
      session,
      userId: request.from_user_id,
      event_key: "input_request.acknowledged",
      title: `${session.full_name} acknowledged your request on “${task.title}”`,
      body: request.question,
      request,
    });
  } else {
    await notifyPerson({
      session,
      userId: request.to_user_id,
      event_key: "input_request.cancelled",
      title: `${session.full_name} cancelled a request on “${task.title}”`,
      body: request.question,
      request,
    });
  }

  await logAudit({
    session,
    org_id: session.org_id,
    action: MOVE_ACTION[move],
    entity_type: "input_request",
    entity_id: request.id,
    entity_label: task.title,
    project_id: task.project_id,
    before_data: { status: "open" },
    after_data: {
      task_id: task.id,
      status: request.status,
      ...(move === "answer" ? { answer } : {}),
    },
    changed_fields:
      move === "answer"
        ? ["status", "answer", "answered_at"]
        : move === "acknowledge"
          ? ["status", "acknowledged_at"]
          : ["status", "cancelled_at", "cancelled_by_name"],
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: `input_request.${MOVE_ACTION[move]}`,
    entity_type: "task",
    entity_id: task.id,
    project_id: task.project_id,
    payload: { input_request_id: request.id, status: request.status },
  });
  announceRequest(session, request, move === "answer" ? "answer" : "request");
  return { ok: true as const, request };
}
