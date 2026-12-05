import "server-only";

import { listLocalUsers, type LocalUser } from "@/lib/auth/local-users";
import { queueEmail } from "@/lib/email/send";
import { escapeHtml } from "@/lib/html/escape";
import { publicAppUrl } from "@/lib/install/config";
import { persistentMap } from "@/lib/persistence/state";
import { tzDateIso } from "@/lib/schedule/progress";
import { getPrefs, resolveChannels } from "@/modules/notifications/rules";
import { pushNotification } from "@/modules/notifications/store";
import { listProjectMembers, listProjects, type Project } from "@/modules/projects/store";
import {
  DUE_STATE_LABEL,
  DUE_STATE_RANK,
  ballInCourt,
  dueInfo,
  type DueInfo,
} from "@/modules/tasks/overdue";
import {
  digestTaskHref,
  primaryDigestTarget,
} from "@/modules/tasks/overdue-digest-href";
import { isBlocked, waitingOn } from "@/modules/tasks/dependencies";
import { listAllTasks, type Task } from "@/modules/tasks/store";

export { primaryOverdueDigestHref } from "@/modules/tasks/overdue-digest-href";

export const OVERDUE_DIGEST_EVENT = "task.overdue_digest";

export type DigestRun = {
  id: string;
  org_id: string;
  digest_date: string;
  user_id: string;
  notification_id: string;
  item_count: number;
  escalated_count: number;
  emailed: boolean;
  created_at: string;
};

/** One row per (digest_date, user): the idempotency key for the daily digest. */
const digestRuns = persistentMap<DigestRun>(
  "task_digest_runs",
  () => new Map(),
  (r) => r.id
);

type Item = { task: Task; project: Project; info: DueInfo };
type BlockedItem = { task: Task; project: Project; waiting: string };

function digestId(date: string, userId: string) {
  return `${date}:${userId}`;
}

/** Project managers for escalation: project-team PMs, else org Project Managers. */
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

function itemLine(i: Item) {
  const when = i.info.flagged && i.info.daysLate === 0
    ? "marked overdue"
    : i.info.state === "due_soon"
      ? i.info.daysLeft === 0
        ? "due today"
        : `due in ${i.info.daysLeft}d`
      : `${i.info.daysLate}d late`;
  return `${i.task.title} (${i.project.code}) — ${DUE_STATE_LABEL[i.info.state]}, ${when}`;
}

function blockedLine(b: BlockedItem) {
  return `Blocked: ${b.task.title} (${b.project.code})${b.waiting ? ` — waiting on ${b.waiting}` : ""}`;
}

export function hasDigestRun(date: string, userId: string) {
  return digestRuns.has(digestId(date, userId));
}

/**
 * Daily due-soon / overdue digest. One bell notification per user (plus
 * e-mail when their channels allow) listing tasks where they hold the ball
 * in court; PMs also get their projects' seriously overdue tasks. Safe to
 * call repeatedly — at most one digest per user per calendar day (AST).
 */
export async function runOverdueDigest(opts: { now?: Date; baseUrl?: string } = {}) {
  const date = tzDateIso(opts.now ?? new Date());
  const baseUrl = (opts.baseUrl ?? publicAppUrl()).replace(/\/$/, "");
  const users = listLocalUsers();
  const userById = new Map(users.map((u) => [u.id, u]));
  const projects = new Map(listProjects().map((p) => [p.id, p]));

  const own = new Map<string, Item[]>();
  const escalated = new Map<string, Item[]>();
  const blocked = new Map<string, BlockedItem[]>();
  const allTasks = listAllTasks();
  const taskById = new Map(allTasks.map((t) => [t.id, t]));
  for (const task of allTasks) {
    const project = projects.get(task.project_id);
    if (!project) continue;
    const blockHolder = ballInCourt(task).id;
    if (blockHolder && userById.has(blockHolder) && isBlocked(task, taskById, date)) {
      const waiting = waitingOn(task, taskById, date, "in_progress")
        .map((w) => w.task.title)
        .join(", ");
      blocked.set(blockHolder, [...(blocked.get(blockHolder) ?? []), { task, project, waiting }]);
    }
    const info = dueInfo(task, date);
    if (info.state === "none") continue;
    const item = { task, project, info };
    const holder = ballInCourt(task).id;
    if (holder && userById.has(holder)) {
      own.set(holder, [...(own.get(holder) ?? []), item]);
    }
    if (info.state === "seriously_overdue") {
      for (const pm of projectManagers(project, users)) {
        if (pm.id === holder) continue;
        escalated.set(pm.id, [...(escalated.get(pm.id) ?? []), item]);
      }
    }
  }

  const recipients = new Set([...own.keys(), ...escalated.keys(), ...blocked.keys()]);
  let notified = 0;
  let skipped = 0;
  let emailed = 0;
  for (const userId of recipients) {
    const user = userById.get(userId);
    if (!user || user.status !== "active") continue;
    const key = digestId(date, userId);
    if (digestRuns.has(key)) {
      skipped += 1;
      continue;
    }
    const mine = (own.get(userId) ?? []).sort(byWorst);
    const esc = (escalated.get(userId) ?? []).sort(byWorst);
    const stuck = blocked.get(userId) ?? [];
    const all = [...mine, ...esc];
    const late = mine.filter((i) => i.info.state !== "due_soon").length;
    const soon = mine.length - late;
    const parts = [
      late ? `${late} overdue` : null,
      soon ? `${soon} due soon` : null,
      esc.length ? `${esc.length} seriously overdue escalated` : null,
      stuck.length ? `${stuck.length} blocked` : null,
    ].filter(Boolean);
    const lines = [
      ...mine.slice(0, 8).map(itemLine),
      ...esc.slice(0, 8).map((i) => `Escalated: ${itemLine(i)}`),
      ...stuck.slice(0, 5).map(blockedLine),
    ];
    const extra = all.length + stuck.length - lines.length;
    if (extra > 0) lines.push(`…and ${extra} more`);
    const projectsTouched = [...all, ...stuck];
    const primary = primaryDigestTarget(mine, esc, stuck);
    const href = digestTaskHref(primary, projectsTouched);
    const channels = resolveChannels(OVERDUE_DIGEST_EVENT, userId);
    const wantsEmail = channels.includes("email") && getPrefs(userId).digest !== "off";

    const note = pushNotification({
      org_id: user.org_id,
      user_id: userId,
      title: `Daily task digest: ${parts.join(", ")}`,
      body: lines.join("\n"),
      event_key: OVERDUE_DIGEST_EVENT,
      project_id: primary?.project.id ?? (
        new Set(projectsTouched.map((i) => i.project.id)).size === 1
          ? projectsTouched[0]!.project.id
          : null
      ),
      entity_type: "task",
      entity_id: primary?.task.id ?? null,
      href,
      channels: wantsEmail ? ["in_app", "email"] : ["in_app"],
    });

    if (wantsEmail) {
      const list = (items: Item[]) =>
        items
          .map(
            (i) =>
              `<li><a href="${escapeHtml(`${baseUrl}/projects/${i.project.id}/tasks?task=${i.task.id}`)}">${escapeHtml(i.task.title)}</a> (${escapeHtml(i.project.code)}) — <strong>${escapeHtml(DUE_STATE_LABEL[i.info.state])}</strong>, ${escapeHtml(i.task.end_date ?? "")}</li>`
          )
          .join("");
      await queueEmail({
        org_id: user.org_id,
        to_email: user.email,
        to_name: user.full_name,
        subject: `[EdgeProjects] Daily task digest — ${parts.join(", ")}`,
        html: [
          `<p>Good morning ${escapeHtml(user.full_name)}, here are the tasks that need you today (${escapeHtml(date)}).</p>`,
          mine.length ? `<h3>Ball in your court</h3><ul>${list(mine)}</ul>` : "",
          esc.length ? `<h3>Seriously overdue on your projects</h3><ul>${list(esc)}</ul>` : "",
          stuck.length
            ? `<h3>Blocked</h3><ul>${stuck
                .map(
                  (b) =>
                    `<li><a href="${escapeHtml(`${baseUrl}/projects/${b.project.id}/tasks?task=${b.task.id}`)}">${escapeHtml(b.task.title)}</a> (${escapeHtml(b.project.code)})${b.waiting ? ` — waiting on ${escapeHtml(b.waiting)}` : ""}</li>`
                )
                .join("")}</ul>`
            : "",
          `<p><a href="${escapeHtml(baseUrl + href)}">Open the task list</a></p>`,
        ].join(""),
        template_key: "task_overdue_digest",
        meta: { digest_date: date, items: all.length },
      });
      emailed += 1;
    }

    digestRuns.set(key, {
      id: key,
      org_id: user.org_id,
      digest_date: date,
      user_id: userId,
      notification_id: note.id,
      item_count: mine.length,
      escalated_count: esc.length,
      emailed: wantsEmail,
      created_at: new Date().toISOString(),
    });
    notified += 1;
  }
  return { date, notified, skipped, emailed };
}
