import { listLocalUsers, type LocalUser } from "@/lib/auth/local-users";
import { tzDateIso } from "@/lib/schedule/progress";
import { taskEntityDeepLink } from "@/modules/notifications/notification-href";
import { listProjectMembers, listProjects, type Project } from "@/modules/projects/store";
import {
  DUE_STATE_RANK,
  ballInCourt,
  dueInfo,
  type DueInfo,
} from "@/modules/tasks/overdue";
import { isBlocked, waitingOn } from "@/modules/tasks/dependencies";
import { listAllTasks, type Task } from "@/modules/tasks/store";

type Item = { task: Task; project: Project; info: DueInfo };
type BlockedItem = { task: Task; project: Project; waiting: string };
export type DigestTarget = { task: Task; project: Project };

function projectManagers(project: Project, users: LocalUser[]): LocalUser[] {
  const active = users.filter((u) => u.status === "active" && u.org_id === project.org_id);
  const pmIds = new Set(
    listProjectMembers(project.id)
      .filter((m) => m.project_role === "pm")
      .map((m) => m.user_id)
  );
  const pms = active.filter((u) => pmIds.has(u.id));
  return pms.length ? pms : active.filter((u) => u.role_name === "Project Manager");
}

function byWorst(a: Item, b: Item) {
  return (
    DUE_STATE_RANK[a.info.state] - DUE_STATE_RANK[b.info.state] ||
    b.info.daysLate - a.info.daysLate ||
    (a.task.end_date ?? "").localeCompare(b.task.end_date ?? "")
  );
}

/** Worst ball-in-court / escalated / blocked row — deep-link target for the notice. */
export function primaryDigestTarget(
  mine: Item[],
  esc: Item[],
  stuck: BlockedItem[]
): DigestTarget | null {
  const due = [...mine, ...esc].sort(byWorst)[0];
  if (due) return { task: due.task, project: due.project };
  const blocked = stuck[0];
  return blocked ? { task: blocked.task, project: blocked.project } : null;
}

export function digestFallbackHref(items: { project: Project }[]) {
  const projects = new Set(items.map((i) => i.project.id));
  if (projects.size === 1) {
    return `/projects/${[...projects][0]}/tasks?due=attention`;
  }
  return "/my-work?due=attention";
}

export function digestTaskHref(primary: DigestTarget | null, items: { project: Project }[]) {
  if (primary) {
    return taskEntityDeepLink(primary.project.id, primary.task.id);
  }
  return digestFallbackHref(items);
}

/**
 * Live repair for older digests that only stored the attention queue URL.
 * Same worst-task pick the daily job uses when composing a new notice.
 */
export function primaryOverdueDigestHref(
  userId: string,
  opts: { now?: Date } = {}
): string | null {
  const date = tzDateIso(opts.now ?? new Date());
  const users = listLocalUsers();
  const projects = new Map(listProjects().map((p) => [p.id, p]));
  const allTasks = listAllTasks();
  const taskById = new Map(allTasks.map((t) => [t.id, t]));

  const mine: Item[] = [];
  const esc: Item[] = [];
  const stuck: BlockedItem[] = [];

  for (const task of allTasks) {
    const project = projects.get(task.project_id);
    if (!project) continue;
    const blockHolder = ballInCourt(task).id;
    if (blockHolder === userId && isBlocked(task, taskById, date)) {
      const waiting = waitingOn(task, taskById, date, "in_progress")
        .map((w) => w.task.title)
        .join(", ");
      stuck.push({ task, project, waiting });
    }
    const info = dueInfo(task, date);
    if (info.state === "none") continue;
    const item = { task, project, info };
    const holder = ballInCourt(task).id;
    if (holder === userId) mine.push(item);
    if (info.state === "seriously_overdue") {
      for (const pm of projectManagers(project, users)) {
        if (pm.id === userId && pm.id !== holder) esc.push(item);
      }
    }
  }

  const primary = primaryDigestTarget(mine, esc, stuck);
  return primary
    ? taskEntityDeepLink(primary.project.id, primary.task.id)
    : null;
}
