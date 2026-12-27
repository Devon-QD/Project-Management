import { listAllDailyLogs, type DailyLog } from "@/modules/field/daily-logs";
import {
  listAllInspections,
  listAllPunch,
  listAllRfis,
  listAllSubmittals,
  type Inspection,
  type PunchItem,
  type Rfi,
  type Submittal,
} from "@/modules/field-control/store";
import { mentionsByNotificationIds } from "@/modules/mentions/store";
import {
  isAttentionQueueHref,
  resolveNotificationHref,
} from "@/modules/notifications/notification-href";
import { listNotifications, type AppNotification } from "@/modules/notifications/store";
import { getComment } from "@/modules/tasks/store";
import { primaryOverdueDigestHref } from "@/modules/tasks/overdue-digest-href";
import "@/modules/notifications/targets";

const OVERDUE_DIGEST_EVENT = "task.overdue_digest";
import type { ProjectAclSession } from "@/lib/permissions/project-acl";
import { filterVisibleProjects } from "@/lib/permissions/project-acl";
import { isActivePortfolioProject } from "@/modules/projects/complete";
import { listProjects } from "@/modules/projects/store";
import {
  getPO,
  listApprovals,
  listPRs,
  type Approval,
  type PurchaseOrder,
  type PurchaseRequest,
} from "@/modules/procurement/store";
import {
  DUE_STATE_RANK,
  ballInCourt,
  dueInfo,
  isBehindPlan,
  isComplete,
  matchesDueFilter,
  type DueFilter,
  type DueInfo,
} from "@/modules/tasks/overdue";
import { isAtRisk } from "@/modules/tasks/at-risk";
import { listAllTasks, type Task } from "@/modules/tasks/store";

export type MyWorkActor = {
  id: string;
  full_name: string;
  role_name: string;
  /** Dual-role: any matching assignee_role counts. */
  role_names?: string[];
};

export type MyWorkTaskRow = {
  task: Task;
  due: DueInfo;
  bic: ReturnType<typeof ballInCourt>;
};

/** Assignee or current ball-in-court holder. */
export function isMyWorkTask(
  task: Pick<Task, "assignee_id" | "ball_in_court_id" | "ball_in_court_name" | "assignee_name">,
  userId: string
) {
  if (!userId) return false;
  if (task.assignee_id === userId) return true;
  return ballInCourt(task).id === userId;
}

export function selectMyWorkTasks(
  tasks: Task[],
  userId: string,
  todayIso: string,
  dueFilter: DueFilter | null
): MyWorkTaskRow[] {
  return tasks
    .map((task) => ({
      task,
      due: dueInfo(task, todayIso),
      bic: ballInCourt(task),
    }))
    .filter(({ task, due }) => {
      if (!isMyWorkTask(task, userId)) return false;
      if (dueFilter) return matchesDueFilter(due.state, dueFilter, isBehindPlan(task, todayIso));
      return !isComplete(task);
    })
    .sort(
      (a, b) =>
        DUE_STATE_RANK[a.due.state] - DUE_STATE_RANK[b.due.state] ||
        b.due.daysLate - a.due.daysLate ||
        (a.task.end_date ?? "9999").localeCompare(b.task.end_date ?? "9999")
    );
}

export function isOwnedByMe(
  owner: string | null | undefined,
  me: Pick<MyWorkActor, "id" | "full_name">
) {
  if (!owner) return false;
  return owner === me.id || owner === me.full_name;
}

const OPEN_PR = new Set<PurchaseRequest["status"]>(["draft", "submitted", "approved"]);

export function selectMyPurchaseRequests(prs: PurchaseRequest[], userId: string) {
  return prs.filter((pr) => pr.requested_by === userId && OPEN_PR.has(pr.status));
}

export function selectMyApprovals(
  approvals: Approval[],
  roleName: string | string[]
) {
  const roles = new Set(
    (Array.isArray(roleName) ? roleName : [roleName]).filter(Boolean)
  );
  return approvals.filter(
    (a) => (a.status === "pending" || a.status === "escalated") && roles.has(a.assignee_role)
  );
}

const OPEN_RFI = new Set<Rfi["status"]>(["open"]);
const OPEN_SUB = new Set<Submittal["status"]>([
  "submitted",
  "under_review",
  "revise_resubmit",
]);

export function isMyBallInCourt(
  row: { ball_in_court_id?: string | null; ball_in_court_name?: string | null },
  me: Pick<MyWorkActor, "id" | "full_name">
) {
  if (row.ball_in_court_id && row.ball_in_court_id === me.id) return true;
  if (row.ball_in_court_name && row.ball_in_court_name === me.full_name)
    return true;
  return false;
}

export function selectMyRfis(items: Rfi[], me: Pick<MyWorkActor, "id" | "full_name">) {
  return items.filter(
    (r) => !r.deleted_at && OPEN_RFI.has(r.status) && isMyBallInCourt(r, me)
  );
}

export function selectMySubmittals(
  items: Submittal[],
  me: Pick<MyWorkActor, "id" | "full_name">
) {
  return items.filter(
    (s) => !s.deleted_at && OPEN_SUB.has(s.status) && isMyBallInCourt(s, me)
  );
}

export function selectMyPunch(items: PunchItem[], me: Pick<MyWorkActor, "id" | "full_name">) {
  return items.filter(
    (p) =>
      !p.deleted_at &&
      p.status !== "closed" &&
      (p.assignee_id === me.id || isOwnedByMe(p.created_by, me))
  );
}

export function selectMyInspections(
  items: Inspection[],
  me: Pick<MyWorkActor, "id" | "full_name">
) {
  return items.filter(
    (i) => !i.deleted_at && i.result === "pending" && isOwnedByMe(i.created_by, me)
  );
}

function dayNum(iso: string) {
  const n = Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(n) ? Math.floor(n / 86_400_000) : Number.NaN;
}

/** Owner's logs in the last `withinDays` calendar days (inclusive of today). */
export function selectMyDailyLogs(
  logs: DailyLog[],
  me: Pick<MyWorkActor, "id" | "full_name">,
  todayIso: string,
  withinDays = 7
) {
  const todayN = dayNum(todayIso);
  return logs.filter((log) => {
    if (!isOwnedByMe(log.created_by, me)) return false;
    const n = dayNum(log.log_date);
    if (!Number.isFinite(n) || !Number.isFinite(todayN)) return false;
    const age = todayN - n;
    return age >= 0 && age <= withinDays;
  });
}

export function selectMyUnreadNotifications(
  notes: AppNotification[],
  userId: string
) {
  return notes.filter((n) => n.user_id === userId && !n.read_at);
}

export type MyWorkSnapshot = {
  tasks: MyWorkTaskRow[];
  prs: PurchaseRequest[];
  approvals: { approval: Approval; po: PurchaseOrder | null }[];
  punch: (PunchItem & { project_id: string })[];
  inspections: (Inspection & { project_id: string })[];
  rfis: Rfi[];
  submittals: Submittal[];
  dailyLogs: DailyLog[];
  notifications: (AppNotification & { parent_id?: string | null })[];
  counts: {
    openTasks: number;
    overdue: number;
    dueSoon: number;
    atRisk: number;
    awaitingApproval: number;
    unread: number;
  };
  empty: boolean;
};

export function loadMyWork(
  actor: MyWorkActor,
  todayIso: string,
  dueFilter: DueFilter | null,
  riskFilter: "at_risk" | null = null,
  session?: ProjectAclSession
): MyWorkSnapshot {
  const listed = session
    ? filterVisibleProjects(session, listProjects())
    : listProjects();
  const projects = listed.filter(isActivePortfolioProject);
  const live = new Set(projects.map((p) => p.id));
  const allTasks = listAllTasks().filter((t) => live.has(t.project_id));
  const mineOpen = selectMyWorkTasks(allTasks, actor.id, todayIso, null);
  const tasks = dueFilter
    ? selectMyWorkTasks(allTasks, actor.id, todayIso, dueFilter)
    : mineOpen;

  const prs = selectMyPurchaseRequests(listPRs(), actor.id).filter((pr) =>
    live.has(pr.project_id)
  );
  const approvals = selectMyApprovals(
    listApprovals(),
    actor.role_names?.length ? actor.role_names : actor.role_name
  )
    .map((approval) => ({ approval, po: getPO(approval.entity_id) }))
    .filter(({ po }) => po != null && live.has(po.project_id));

  const punch = selectMyPunch(
    listAllPunch().filter((p) => live.has(p.project_id)),
    actor
  );
  const rfis = selectMyRfis(
    listAllRfis().filter((r) => live.has(r.project_id)),
    actor
  );
  const submittals = selectMySubmittals(
    listAllSubmittals().filter((s) => live.has(s.project_id)),
    actor
  );
  const inspections = selectMyInspections(
    listAllInspections().filter((i) => live.has(i.project_id)),
    actor
  );
  const dailyLogs = selectMyDailyLogs(
    listAllDailyLogs().filter((log) => live.has(log.project_id)),
    actor,
    todayIso
  );
  const unread = selectMyUnreadNotifications(
    listNotifications(actor.id, 50),
    actor.id
  );
  const mentionByNotice = mentionsByNotificationIds(unread.map((n) => n.id));
  let digestRepairHref: string | null | undefined;
  const notifications = unread.map((n) => {
    const mention = mentionByNotice.get(n.id);
    const parent_id =
      mention?.parent_id ??
      (n.entity_type === "task_comment" && n.entity_id
        ? (getComment(n.entity_id)?.task_id ?? null)
        : null);
    let href = resolveNotificationHref({
      event_key: n.event_key,
      href: n.href ?? mention?.href,
      project_id: n.project_id,
      entity_type: n.entity_type,
      entity_id: n.entity_id,
      parent_id,
    });
    if (
      n.event_key === OVERDUE_DIGEST_EVENT &&
      isAttentionQueueHref(href ?? n.href)
    ) {
      if (digestRepairHref === undefined) {
        digestRepairHref = primaryOverdueDigestHref(actor.id) ?? null;
      }
      href = digestRepairHref ?? href;
    }
    return {
      ...n,
      parent_id,
      href,
    };
  });

  const overdue = mineOpen.filter(
    (r) => r.due.state === "overdue" || r.due.state === "seriously_overdue"
  ).length;
  const dueSoon = mineOpen.filter((r) => r.due.state === "due_soon").length;
  const atRisk = mineOpen.filter((r) => isAtRisk(r.task)).length;
  const tasksOut = riskFilter
    ? tasks.filter((r) => isAtRisk(r.task))
    : tasks;

  const empty =
    mineOpen.length === 0 &&
    prs.length === 0 &&
    approvals.length === 0 &&
    punch.length === 0 &&
    inspections.length === 0 &&
    rfis.length === 0 &&
    submittals.length === 0 &&
    dailyLogs.length === 0 &&
    notifications.length === 0;

  return {
    tasks: tasksOut,
    prs,
    approvals,
    punch,
    inspections,
    rfis,
    submittals,
    dailyLogs,
    notifications,
    counts: {
      openTasks: mineOpen.length,
      overdue,
      dueSoon,
      atRisk,
      awaitingApproval: approvals.length,
      unread: notifications.length,
    },
    empty,
  };
}
