/**
 * Inbox → Needs my input, server side (1.12.0): gathers the signed-in
 * person's items from the stores with the existing visibility and
 * permission rules, then hands them to the pure list builder
 * (needs-input.ts). No "server-only" marker so unit tests can load it.
 *
 * Who sees what:
 *   - mentions: theirs, unread, whose source still exists, on a project they
 *     can open (or none, e.g. announcements);
 *   - input requests: open, addressed to them, on a live task they can open;
 *   - approvals: pending/escalated for one of their roles, within their
 *     procurement.approve amount limit, PO on a project they can open, due
 *     within three days or overdue;
 *   - ball in court: open tasks explicitly passed to them on active projects
 *     they can open;
 *   - deadlines (1.19.1): open tasks assigned to them on active projects they
 *     can open, whose deadline (their own, or the contract's) has passed or
 *     is at most 5 working days away on the task's calendar.
 */
import { listLocalUsers } from "@/lib/auth/local-users";
import type { SessionPayload } from "@/lib/auth/session";
import { formatMoney } from "@/lib/format";
import { hasPermission } from "@/lib/permissions/check";
import {
  canWriteProject,
  filterVisibleProjects,
} from "@/lib/permissions/project-acl";
import { sessionRoleNames } from "@/lib/permissions/session-roles";
import { deadlineOf, deadlineStatus } from "@/lib/schedule/deadline";
import { tzDateIso } from "@/lib/schedule/progress";
import { ackStampsFor } from "@/modules/inbox/ack-store";
import {
  approvalItem,
  ballItem,
  deadlineItem,
  deadlineWindow,
  mentionItem,
  requestItem,
  selectBallInCourt,
  selectDueApprovals,
  selectMyOpenTasks,
  selectOpenRequests,
  selectUnreadMentions,
  sortNeedsInput,
  summarizeNeedsInput,
  withoutAcknowledged,
  type NeedsInputItem,
  type NeedsInputSummary,
} from "@/modules/inbox/needs-input";
import { inputRequestHref } from "@/modules/input-requests/model";
import { listOpenInputRequestsFor } from "@/modules/input-requests/store";
import { describeMentionSource } from "@/modules/mentions/source";
import { listUnreadMentionsFor, type Mention } from "@/modules/mentions/store";
import { resolveNotificationHref } from "@/modules/notifications/notification-href";
import { isEntityLive } from "@/modules/notifications/targets";
import { getPO, listApprovals } from "@/modules/procurement/store";
import { isActivePortfolioProject } from "@/modules/projects/complete";
import { listProjects, type Project } from "@/modules/projects/store";
import { contractDeadlineDates } from "@/modules/schedule/deadlines";
import { taskWorkCalendar } from "@/modules/schedule/import/store";
import { getComment, getTask, listAllTasks, type Task } from "@/modules/tasks/store";

/** Collections the list reads (SQL is the source of truth). */
export const NEEDS_INPUT_COLLECTIONS = [
  "projects",
  "project_members",
  "users",
  "tasks",
  "task_comments",
  "mentions",
  "notifications",
  "input_requests",
  "inbox_acks",
  "approvals",
  "purchase_orders",
  "contract_deadlines",
  "schedule_calendars",
] as const;

function projectLabel(p: Pick<Project, "code" | "name"> | undefined | null) {
  if (!p) return null;
  return p.code ? `${p.code} · ${p.name}` : p.name;
}

function taskHref(projectId: string, taskId: string) {
  return `/projects/${projectId}/tasks?${new URLSearchParams({ task: taskId }).toString()}`;
}

/** The task a mention sits on (its own task, or the comment's task). */
export function mentionTaskId(m: Pick<Mention, "source_type" | "source_id" | "parent_id">) {
  if (m.source_type === "task") return m.source_id;
  if (m.source_type === "task_comment") {
    return m.parent_id ?? getComment(m.source_id)?.task_id ?? null;
  }
  return null;
}

/**
 * A task's deadline as Needs my input shows it, or null when it is not
 * listed (no deadline, or more than 5 working days away). The plain-words
 * status is dropped when it would contradict a passed deadline.
 */
export function taskDeadlineEntry(
  task: Task,
  todayIso: string,
  contractDeadlines?: Readonly<Record<string, string>>
) {
  const deadline = deadlineOf(task, contractDeadlines ?? contractDeadlineDates([task]));
  if (!deadline) return null;
  const calendar = taskWorkCalendar(task.project_id, task.calendar_id);
  const window = deadlineWindow(deadline.date, todayIso, calendar);
  if (!window) return null;
  const status = deadlineStatus({ deadline: deadline.date, finish: task.end_date, calendar });
  const contradicts =
    window.due === "overdue" && (status?.state === "early" || status?.state === "on");
  return { deadline, window, statusText: status && !contradicts ? status.text : null };
}

export type NeedsInput = {
  items: NeedsInputItem[];
  summary: NeedsInputSummary;
  /** YYYY-MM-DD (Trinidad and Tobago) the due labels were worked out on. */
  today: string;
  /**
   * Server time (ms) this list was read at. The browser keeps the newest
   * copy: a page refresh that started before a push must not undo the
   * fetch the push made (1.20.0).
   */
  asOf: number;
};

export function loadNeedsInput(
  session: SessionPayload,
  opts: { todayIso?: string; nowMs?: number } = {}
): NeedsInput {
  const asOf = Date.now();
  const todayIso = opts.todayIso ?? tzDateIso();
  const nowMs = opts.nowMs ?? asOf;
  const me = session.sub;
  const users = new Map(listLocalUsers().map((u) => [u.id, u]));
  const visible = new Map(
    filterVisibleProjects(session, listProjects()).map((p) => [p.id, p])
  );
  const active = new Map(
    [...visible.values()].filter(isActivePortfolioProject).map((p) => [p.id, p])
  );
  const items: NeedsInputItem[] = [];

  // ---- unread @mentions
  for (const m of selectUnreadMentions(listUnreadMentionsFor(me), me)) {
    if (m.project_id && !visible.has(m.project_id)) continue;
    if (!isEntityLive(m.source_type, m.source_id)) continue;
    const project = m.project_id ? visible.get(m.project_id) : null;
    const taskId = mentionTaskId(m);
    const task = taskId ? getTask(taskId) : null;
    const author = users.get(m.author_id);
    items.push(
      mentionItem(m, {
        authorName: author?.full_name ?? "Someone",
        where: describeMentionSource(m.source_type, m.source_label),
        canReply: Boolean(task) && canWriteProject(session, task!.project_id),
        projectId: m.project_id,
        projectLabel: projectLabel(project),
        taskId: task?.id ?? null,
        taskTitle: task?.title ?? null,
        href: resolveNotificationHref({
          event_key: "mention.created",
          href: m.href,
          project_id: m.project_id,
          entity_type: m.source_type,
          entity_id: m.source_id,
          parent_id: m.source_type === "task_comment" ? taskId : null,
        }),
      })
    );
  }

  // ---- open input requests addressed to me
  for (const r of selectOpenRequests(listOpenInputRequestsFor(me), me)) {
    const project = visible.get(r.project_id);
    const task = getTask(r.task_id);
    if (!project || !task) continue;
    items.push(
      requestItem(r, {
        todayIso,
        fromName: users.get(r.from_user_id)?.full_name ?? r.from_name,
        projectId: r.project_id,
        projectLabel: projectLabel(project),
        taskId: task.id,
        taskTitle: task.title,
        href: inputRequestHref(r),
      })
    );
  }

  // ---- approvals my role can decide, due soon or overdue
  for (const a of selectDueApprovals(listApprovals(), sessionRoleNames(session), nowMs)) {
    const po = getPO(a.entity_id);
    if (!po) continue;
    const project = active.get(po.project_id);
    if (!project) continue;
    if (!hasPermission(session, "procurement.approve", { amount: a.amount_base })) continue;
    items.push(
      approvalItem(a, {
        nowMs,
        poNumber: po.number ?? null,
        amountLabel: formatMoney(a.amount_base),
        createdAt: po.submitted_at ?? a.due_at,
        projectId: po.project_id,
        projectLabel: projectLabel(project),
        taskId: null,
        taskTitle: null,
        href: "/procurement/approvals",
      })
    );
  }

  // ---- tasks whose ball is in my court
  const activeTasks = listAllTasks().filter((t) => active.has(t.project_id));
  const myTasks = selectBallInCourt(activeTasks, me);
  for (const t of myTasks) {
    items.push(
      ballItem(t, {
        todayIso,
        assigneeName:
          (t.assignee_id ? users.get(t.assignee_id)?.full_name : null) ??
          t.assignee_name ??
          null,
        canReply: canWriteProject(session, t.project_id),
        projectId: t.project_id,
        projectLabel: projectLabel(active.get(t.project_id)),
        taskId: t.id,
        taskTitle: t.title,
        href: taskHref(t.project_id, t.id),
      })
    );
  }

  // ---- my open tasks whose deadline has passed or is 5 working days away
  const mine = selectMyOpenTasks(activeTasks, me);
  const contractDates = contractDeadlineDates(mine);
  for (const t of mine) {
    const entry = taskDeadlineEntry(t, todayIso, contractDates);
    if (!entry) continue;
    items.push(
      deadlineItem(t, {
        ...entry,
        canReply: canWriteProject(session, t.project_id),
        projectId: t.project_id,
        projectLabel: projectLabel(active.get(t.project_id)),
        taskId: t.id,
        taskTitle: t.title,
        href: taskHref(t.project_id, t.id),
      })
    );
  }

  const list = sortNeedsInput(withoutAcknowledged(items, ackStampsFor(me)));
  return { items: list, summary: summarizeNeedsInput(list), today: todayIso, asOf };
}
