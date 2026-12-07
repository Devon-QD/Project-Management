import "server-only";

import { listLocalUsers, type LocalUser } from "@/lib/auth/local-users";
import { queueEmail } from "@/lib/email/send";
import { escapeHtml } from "@/lib/html/escape";
import { publicAppUrl } from "@/lib/install/config";
import { resolveChannels } from "@/modules/notifications/rules";
import { pushNotification } from "@/modules/notifications/store";
import { getProject, listProjectMembers, type Project } from "@/modules/projects/store";
import {
  astDay,
  daysPastTarget,
  EPISODE_LEVEL_LABEL,
  reminderDue,
  type TaskRiskEpisode,
} from "@/modules/tasks/episodes";
import {
  getTask,
  listOpenEpisodes,
  patchEpisode,
  type Task,
} from "@/modules/tasks/store";

/** Whole team: the task is still at risk / blocked after its date. */
export const EPISODE_OVERDUE_EVENT = "task.at_risk_overdue";
/** The assignee: the back-on-track date is tomorrow. */
export const EPISODE_DUE_SOON_EVENT = "task.at_risk_due_soon";

/** Collections the reminder job reads (SQL is the source of truth). */
export const EPISODE_REMINDER_COLLECTIONS = [
  "tasks",
  "task_risk_episodes",
  "task_status_updates",
  "projects",
  "project_members",
  "users",
  "notifications",
  "user_notification_prefs",
  "notification_rules",
] as const;

const FINISHED = new Set(["done", "cancelled", "na"]);

function fmt(iso: string) {
  const d = new Date(`${iso}T12:00:00Z`);
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

type MailItem = { title: string; line: string; url: string };

/**
 * People "associated with the project" (owner, 2026-12-07): the active
 * members of its team, plus the task's assignee when not on it.
 */
export function episodeRecipients(
  task: Pick<Task, "assignee_id">,
  project: Pick<Project, "id" | "org_id">,
  users: readonly LocalUser[]
): LocalUser[] {
  const ids = new Set(listProjectMembers(project.id).map((m) => m.user_id));
  if (task.assignee_id) ids.add(task.assignee_id);
  return users.filter(
    (u) => ids.has(u.id) && u.status === "active" && u.org_id === project.org_id
  );
}

/** The assignee, else whoever opened it, if still active. */
function headsUpRecipients(ep: TaskRiskEpisode, task: Task, users: readonly LocalUser[]) {
  const id = task.assignee_id ?? ep.opened_by;
  return users.filter((u) => u.id === id && u.status === "active" && u.org_id === task.org_id);
}

/**
 * At risk / Blocked reminders (1.46.0), once a day from 07:00 AST:
 * - the day before the back-on-track date, the assignee gets a heads-up;
 * - from the day after it, while the task is still at risk or blocked,
 *   everyone on the project team (and the assignee) is told, again every
 *   7 days until it is back on track or its date moves.
 * In-app per task; e-mail (where each person's settings allow) as one
 * message per person per run. Safe to call repeatedly: the episode keeps
 * the day it last reminded.
 */
export async function runEpisodeReminders(opts: { now?: Date; baseUrl?: string } = {}) {
  const today = astDay(opts.now ?? new Date());
  const baseUrl = (opts.baseUrl ?? publicAppUrl()).replace(/\/$/, "");
  const users = listLocalUsers();
  const mail = new Map<string, { user: LocalUser; items: MailItem[] }>();
  let headsUp = 0;
  let overdue = 0;
  let notified = 0;

  for (const ep of listOpenEpisodes()) {
    const due = reminderDue(ep, today);
    if (!due) continue;
    const task = getTask(ep.task_id);
    if (!task || task.deleted_at || FINISHED.has(task.status)) continue;
    const project = getProject(task.project_id);
    if (!project) continue;
    const level = EPISODE_LEVEL_LABEL[ep.level];
    const url = `${baseUrl}/projects/${project.id}/tasks?task=${task.id}`;
    const href = `/projects/${project.id}/tasks?task=${task.id}`;
    const target = ep.target!;

    let title: string;
    let body: string;
    let event: string;
    let recipients: LocalUser[];
    if (due === "heads_up") {
      event = EPISODE_DUE_SOON_EVENT;
      title = `“${task.title}” is due back on track tomorrow`;
      body = `${level} since ${fmt(ep.since)} in ${project.code}. Back on track by ${fmt(target)}: add a note, move the date or mark it back on track.`;
      recipients = headsUpRecipients(ep, task, users);
      patchEpisode(ep.id, { heads_up_on: today });
      headsUp += 1;
    } else {
      const past = daysPastTarget(target, today);
      event = EPISODE_OVERDUE_EVENT;
      title = `Still ${level.toLowerCase()}: “${task.title}” is ${past} day${past === 1 ? "" : "s"} past its back-on-track date`;
      body = `${project.code} · ${level} since ${fmt(ep.since)}, back on track by ${fmt(target)}${task.assignee_name ? `; assignee ${task.assignee_name}` : ""}. Open the task to add a note, move the date or mark it back on track.`;
      recipients = episodeRecipients(task, project, users);
      patchEpisode(ep.id, { reminded_on: today, reminder_count: ep.reminder_count + 1 });
      overdue += 1;
    }

    for (const user of recipients) {
      const channels = resolveChannels(event, user.id);
      pushNotification({
        org_id: user.org_id,
        user_id: user.id,
        title,
        body,
        event_key: event,
        project_id: project.id,
        entity_type: "task",
        entity_id: task.id,
        href,
        channels,
      });
      notified += 1;
      if (channels.includes("email") && user.email) {
        const box = mail.get(user.id) ?? { user, items: [] };
        box.items.push({ title, line: body, url });
        mail.set(user.id, box);
      }
    }
  }

  let emailed = 0;
  for (const { user, items } of mail.values()) {
    const subject =
      items.length === 1
        ? `[EdgeProjects] ${items[0]!.title}`
        : `[EdgeProjects] ${items.length} tasks at risk or blocked need attention`;
    const html = `<p>Tasks still at risk or blocked, or due back on track tomorrow:</p><ul>${items
      .map(
        (i) =>
          `<li><a href="${escapeHtml(i.url)}"><strong>${escapeHtml(i.title)}</strong></a><br>${escapeHtml(i.line)}</li>`
      )
      .join("")}</ul>`;
    await queueEmail({
      org_id: user.org_id,
      to_email: user.email,
      to_name: user.full_name,
      subject,
      html,
      template_key: "task_at_risk_reminders",
      meta: { date: today, count: items.length },
    });
    emailed += 1;
  }
  return { date: today, headsUp, overdue, notified, emailed };
}
