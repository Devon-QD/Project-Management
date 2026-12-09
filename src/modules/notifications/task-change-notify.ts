/**
 * Task change notices (1.54.0), server side. A write path calls
 * `trackTaskChanges` before it changes anything and `.notify(session)` after:
 * every other project member then hears what changed, in the bell (and a toast
 * if they are online), by email straight away for At risk / Blocked, and in
 * the daily digest for the rest.
 *
 * No "server-only" marker so unit tests can load it; it reads the stores, so
 * a client import fails the build anyway.
 */
import { listLocalUsers } from "@/lib/auth/local-users";
import type { SessionPayload } from "@/lib/auth/session";
import { publicAppUrl } from "@/lib/install/config";
import { tzDateIso, tzMomentIso } from "@/lib/schedule/progress";
import { resolveNotificationHref } from "@/modules/notifications/notification-href";
import { getPrefs, resolveChannels, type UserNotificationPrefs } from "@/modules/notifications/rules";
import {
  findGroupableNotification,
  pushNotification,
  refreshNotification,
  removeNotification,
  type AppNotification,
} from "@/modules/notifications/store";
import {
  GROUP_WINDOW_MS,
  SUMMARY_OVER,
  TASK_CHANGE_EVENT,
  TASK_CHANGES_SUMMARY_EVENT,
  changeBody,
  changeTitle,
  countChanges,
  diffSnapshots,
  isGroupable,
  mergeChanges,
  plural,
  snapTask,
  summaryBody,
  type TaskChange,
  type TaskSnap,
} from "@/modules/notifications/task-change-model";
import { getProject, listProjectMembers } from "@/modules/projects/store";
import { getTaskIncludingDeleted, listTasks } from "@/modules/tasks/store";

type Recipient = { id: string; email: string; full_name: string };

function snapshot(projectId: string, only: Set<string> | null): Map<string, TaskSnap> {
  const out = new Map<string, TaskSnap>();
  if (only) {
    for (const id of only) {
      const t = getTaskIncludingDeleted(id);
      if (t && t.project_id === projectId) out.set(id, snapTask(t));
    }
  } else {
    for (const t of listTasks(projectId)) out.set(t.id, snapTask(t));
  }
  return out;
}

/** Everyone on the project team except the person who made the change. */
export function projectRecipients(projectId: string, actorId: string): Recipient[] {
  const users = new Map(listLocalUsers().map((u) => [u.id, u]));
  const out: Recipient[] = [];
  const seen = new Set<string>();
  for (const m of listProjectMembers(projectId)) {
    if (m.user_id === actorId || seen.has(m.user_id)) continue;
    const u = users.get(m.user_id);
    if (!u || u.status === "deactivated" || u.status === "locked") continue;
    seen.add(u.id);
    out.push({ id: u.id, email: u.email, full_name: u.full_name });
  }
  return out;
}

/** True between quiet_hours_start and quiet_hours_end (app time zone). */
export function inQuietHours(prefs: Pick<UserNotificationPrefs, "quiet_hours_start" | "quiet_hours_end">, at = new Date()) {
  const start = prefs.quiet_hours_start;
  const end = prefs.quiet_hours_end;
  if (!start || !end || !/^\d\d:\d\d$/.test(start) || !/^\d\d:\d\d$/.test(end) || start === end) {
    return false;
  }
  const now = tzMomentIso(at).slice(11, 16);
  return start < end ? now >= start && now < end : now >= start || now < end;
}

function esc(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

function absolute(href: string) {
  return href.startsWith("http") ? href : `${publicAppUrl()}${href}`;
}

async function emailNotice(
  user: Recipient,
  orgId: string,
  n: AppNotification,
  projectLabel: string
) {
  if (!user.email) return false;
  // Loaded on use: the mailer is server-only and task actions' tests load this file.
  const { queueEmail } = await import("@/lib/email/send");
  await queueEmail({
    org_id: orgId,
    to_email: user.email,
    to_name: user.full_name,
    subject: `[${projectLabel}] ${n.title}`,
    html: `<p><strong>${esc(n.title)}</strong></p><p>${esc(n.body)}</p>${
      n.href ? `<p><a href="${esc(absolute(n.href))}">Open the task</a></p>` : ""
    }`,
    template_key: n.event_key.replace(/\./g, "_"),
    meta: { project_id: n.project_id, task_id: n.entity_id },
  });
  return true;
}

export type NotifyOptions = {
  /** The note typed with a status pulse, by task id. */
  notes?: Record<string, string | null | undefined>;
  /** Words for the summary notice ("Schedule update", "Gantt table"). */
  source?: string;
  /** One summary notice however few tasks changed (imports). */
  summary?: boolean;
};

export type NotifyResult = { tasks: number; notices: number; emails: number };

/** Tell the team. Exposed for tests; actions use `trackTaskChanges`. */
export async function notifyTaskChanges(
  session: Pick<SessionPayload, "sub" | "full_name" | "org_id">,
  projectId: string,
  rows: { task: TaskSnap; changes: TaskChange[] }[],
  opts: NotifyOptions = {}
): Promise<NotifyResult> {
  const result: NotifyResult = { tasks: rows.length, notices: 0, emails: 0 };
  if (!rows.length) return result;
  const project = getProject(projectId);
  if (!project) return result;
  const projectLabel = project.code || project.name;
  const recipients = projectRecipients(projectId, session.sub);
  if (!recipients.length) return result;
  const year = tzDateIso().slice(0, 4);
  const actor = session.full_name || "Someone";

  // Notes from a status pulse go on the flag line.
  for (const r of rows) {
    const note = opts.notes?.[r.task.id]?.trim();
    if (!note) continue;
    r.changes = r.changes.map((c) =>
      c.kind === "flagged" || c.kind === "back_on_track" ? { ...c, note } : c
    );
  }

  const summarise = opts.summary === true || rows.length > SUMMARY_OVER;
  // A summary still tells each flag on its own: that is the news people need.
  const single = summarise ? rows.filter((r) => r.changes[0]!.kind === "flagged") : rows;

  for (const user of recipients) {
    const prefs = getPrefs(user.id);
    const quiet = inQuietHours(prefs);

    if (summarise) {
      const counts = countChanges(rows);
      const href = `/projects/${projectId}/schedule`;
      pushNotification({
        org_id: session.org_id,
        user_id: user.id,
        title: `${actor} changed ${plural(counts.tasks, "task")} on ${projectLabel}${opts.source ? ` (${opts.source})` : ""}`,
        body: summaryBody(counts),
        event_key: TASK_CHANGES_SUMMARY_EVENT,
        project_id: projectId,
        entity_type: "project",
        entity_id: projectId,
        href,
        channels: resolveChannels(TASK_CHANGES_SUMMARY_EVENT, user.id),
        actor_id: session.sub,
        meta: {
          tasks: rows.slice(0, 50).map((r) => ({ id: r.task.id, title: r.task.title, changes: r.changes })),
        },
      });
      result.notices += 1;
    }

    for (const r of single) {
      const event = TASK_CHANGE_EVENT[r.changes[0]!.kind];
      const channels = resolveChannels(event, user.id);
      const href =
        resolveNotificationHref({
          event_key: event,
          project_id: projectId,
          entity_type: "task",
          entity_id: r.task.id,
        }) ?? `/projects/${projectId}/tasks?task=${r.task.id}`;

      // Repeat quiet edits by the same person fold into their unread notice.
      if (isGroupable(r.changes)) {
        const prior = findGroupableNotification({
          userId: user.id,
          eventKey: event,
          entityId: r.task.id,
          actorId: session.sub,
          sinceIso: new Date(Date.now() - GROUP_WINDOW_MS).toISOString(),
        });
        const priorChanges = (prior?.meta?.changes as TaskChange[] | undefined) ?? null;
        if (prior && priorChanges) {
          const merged = mergeChanges(priorChanges, r.changes);
          if (!merged) {
            removeNotification(prior.id);
          } else {
            refreshNotification(prior.id, {
              title: changeTitle(actor, r.task.title, merged[0]!),
              body: changeBody(merged, year),
              meta: { ...prior.meta, changes: merged },
            });
          }
          result.notices += 1;
          continue;
        }
      }

      const n = pushNotification({
        org_id: session.org_id,
        user_id: user.id,
        title: changeTitle(actor, r.task.title, r.changes[0]!),
        body: changeBody(r.changes, year),
        event_key: event,
        project_id: projectId,
        entity_type: "task",
        entity_id: r.task.id,
        href,
        channels,
        actor_id: session.sub,
        meta: { changes: r.changes },
      });
      result.notices += 1;
      // Quiet hours: the email waits for the digest.
      if (channels.includes("email") && prefs.email_enabled && !quiet) {
        if (await emailNotice(user, session.org_id, n, projectLabel)) {
          n.meta = { ...n.meta, emailed: true };
          result.emails += 1;
        }
      }
    }
  }
  return result;
}

/**
 * Snapshot the tasks a write may change. `ids` limits it to the tasks the
 * person edited: tasks that automatic scheduling moves as a knock-on are not
 * news of their own. Leave it out (imports) to watch the whole project.
 */
export function trackTaskChanges(projectId: string, ids?: Iterable<string>) {
  const only = ids ? new Set([...ids].filter(Boolean)) : null;
  const before = snapshot(projectId, only);
  return {
    /** Diff and tell the team. Never throws: a failed notice must not fail the save. */
    async notify(
      session: Pick<SessionPayload, "sub" | "full_name" | "org_id">,
      opts: NotifyOptions = {}
    ): Promise<NotifyResult> {
      try {
        const after = snapshot(projectId, only ? new Set(before.keys()) : null);
        return await notifyTaskChanges(session, projectId, diffSnapshots(before, after), opts);
      } catch (err) {
        console.warn("[task-change-notify] failed", err);
        return { tasks: 0, notices: 0, emails: 0 };
      }
    },
  };
}
