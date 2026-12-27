import "server-only";

import { listLocalUsers } from "@/lib/auth/local-users";
import type { SessionPayload } from "@/lib/auth/session";
import { queueEmail } from "@/lib/email/send";
import { resolveNotificationHref } from "@/modules/notifications/notification-href";
import { resolveChannels } from "@/modules/notifications/rules";
import { pushNotification } from "@/modules/notifications/store";
import type { Task } from "@/modules/tasks/store";
import { listProjectMembers } from "@/modules/projects/store";
import { projectRoleLabel } from "@/modules/projects/team-roles";
import { escapeHtml } from "@/lib/html/escape";
import { publicAppUrl } from "@/lib/install/config";

/** Email readers have no page to resolve "/projects/…" against. */
function absoluteLink(href: string) {
  return escapeHtml(/^https?:/.test(href) ? href : `${publicAppUrl()}${href}`);
}

type MemberChangeUser = { id: string; email: string; full_name: string };

/** Toast + inbox for the subject and every remaining teammate. Skip the actor. */
export async function notifyProjectMemberChange(input: {
  org_id: string;
  project_id: string;
  project_code: string;
  project_name: string;
  event_key: "member.added" | "member.removed";
  actor: SessionPayload;
  user: MemberChangeUser;
  project_role?: string;
  /** User ids still on the team after the change (not the removed person). */
  remainingUserIds?: string[];
}) {
  const added = input.event_key === "member.added";
  const role = projectRoleLabel(input.project_role ?? "member");
  const projectLabel = `${input.project_code} · ${input.project_name}`;
  const href =
    resolveNotificationHref({
      event_key: input.event_key,
      project_id: input.project_id,
    }) ?? `/projects/${input.project_id}`;

  const recipients: { user: MemberChangeUser; kind: "subject" | "teammate" }[] =
    [];
  const seen = new Set<string>();
  const addRecipient = (user: MemberChangeUser, kind: "subject" | "teammate") => {
    if (!user.id || user.id === input.actor.sub || seen.has(user.id)) return;
    seen.add(user.id);
    recipients.push({ user, kind });
  };

  addRecipient(input.user, "subject");
  for (const id of input.remainingUserIds ?? []) {
    if (!id || id === input.user.id) continue;
    const user = listLocalUsers().find((u) => u.id === id);
    if (user) addRecipient(user, "teammate");
  }

  for (const { user, kind } of recipients) {
    const title =
      kind === "subject"
        ? added
          ? `${input.actor.full_name} added you to ${projectLabel}`
          : `${input.actor.full_name} removed you from ${projectLabel}`
        : added
          ? `${input.actor.full_name} added ${input.user.full_name} to ${projectLabel}`
          : `${input.actor.full_name} removed ${input.user.full_name} from ${projectLabel}`;
    const body =
      kind === "subject"
        ? added
          ? `You were added as ${role}.`
          : "You are no longer on this project team."
        : added
          ? `${input.user.full_name} was added as ${role}.`
          : `${input.user.full_name} is no longer on this project team.`;
    const channels = resolveChannels(input.event_key, user.id);
    pushNotification({
      org_id: input.org_id,
      user_id: user.id,
      title,
      body,
      event_key: input.event_key,
      project_id: input.project_id,
      entity_type: "project",
      entity_id: input.project_id,
      href,
      channels,
    });
    if (channels.includes("email") && user.email) {
      await queueEmail({
        org_id: input.org_id,
        to_email: user.email,
        to_name: user.full_name,
        subject: `[EdgeProjects] ${title}`,
        html: `<p>${escapeHtml(body)}</p><p><a href="${absoluteLink(href)}">Open</a></p>`,
        template_key: input.event_key.replace(/\./g, "_"),
        meta: { project_id: input.project_id },
      });
    }
  }
}

/** Notify project members on task update (rules + prefs). */
export async function notifyTaskUpdated(input: {
  org_id: string;
  project_id: string;
  task: Task;
  actor: SessionPayload;
}) {
  const members = listProjectMembers(input.project_id);
  const recipients = members
    .map((m) => listLocalUsers().find((u) => u.id === m.user_id))
    .filter(Boolean)
    .filter((u) => u && u.id !== input.actor.sub);

  for (const user of recipients) {
    if (!user) continue;
    const channels = resolveChannels("task.updated", user.id);
    const href =
      resolveNotificationHref({
        event_key: "task.updated",
        project_id: input.project_id,
        entity_type: "task",
        entity_id: input.task.id,
      }) ?? `/projects/${input.project_id}/tasks?task=${input.task.id}`;
    pushNotification({
      org_id: input.org_id,
      user_id: user.id,
      title: `Task updated: ${input.task.title}`,
      body: `${input.actor.full_name} set status to ${input.task.status}`,
      event_key: "task.updated",
      project_id: input.project_id,
      entity_type: "task",
      entity_id: input.task.id,
      href,
      channels,
    });

    if (channels.includes("email")) {
      await queueEmail({
        org_id: input.org_id,
        to_email: user.email,
        to_name: user.full_name,
        subject: `[EdgeProjects] Task updated: ${input.task.title}`,
        html: `<p><strong>${escapeHtml(input.actor.full_name)}</strong> updated <em>${escapeHtml(input.task.title)}</em> to <strong>${escapeHtml(input.task.status.replace(/_/g, " "))}</strong>.</p><p><a href="${absoluteLink(href)}">Open the task</a></p>`,
        template_key: "task_updated",
        meta: { task_id: input.task.id },
      });
    }
  }
}

/** Notify the project team that the project was marked complete. */
export async function notifyProjectCompleted(input: {
  org_id: string;
  project_id: string;
  code: string;
  name: string;
  actor: SessionPayload;
}) {
  const members = listProjectMembers(input.project_id);
  const recipients = members
    .map((m) => listLocalUsers().find((u) => u.id === m.user_id))
    .filter(Boolean);

  const title = `${input.code} marked complete`;
  const body = `${input.actor.full_name} marked ${input.code} · ${input.name} complete. Open the project to view the completion snapshot.`;
  const href = `/projects/${input.project_id}`;

  for (const user of recipients) {
    if (!user) continue;
    const channels = resolveChannels("project.completed", user.id);
    pushNotification({
      org_id: input.org_id,
      user_id: user.id,
      title,
      body,
      event_key: "project.completed",
      project_id: input.project_id,
      entity_type: "project",
      entity_id: input.project_id,
      href,
      channels,
    });

    if (channels.includes("email") && user.email) {
      await queueEmail({
        org_id: input.org_id,
        to_email: user.email,
        to_name: user.full_name,
        subject: `[EdgeProjects] ${title}`,
        html: `<p><strong>${escapeHtml(input.actor.full_name)}</strong> marked <em>${escapeHtml(`${input.code} · ${input.name}`)}</em> complete.</p><p><a href="${absoluteLink(href)}">Open project</a></p>`,
        template_key: "project_completed",
        meta: { project_id: input.project_id },
      });
    }
  }
}

/** In-app (and email when the rule allows) notices for field/control items. */
export async function notifyFieldRecipients(input: {
  org_id: string;
  project_id: string;
  event_key: string;
  entity_type: string;
  entity_id: string;
  title: string;
  body: string;
  href: string;
  actor: SessionPayload;
  userIds?: string[];
}) {
  const memberIds = listProjectMembers(input.project_id).map((m) => m.user_id);
  const ids = input.userIds?.length ? input.userIds : memberIds;
  const seen = new Set<string>();
  for (const id of ids) {
    if (!id || id === input.actor.sub || seen.has(id)) continue;
    seen.add(id);
    const user = listLocalUsers().find((u) => u.id === id);
    if (!user) continue;
    const channels = resolveChannels(input.event_key, user.id);
    pushNotification({
      org_id: input.org_id,
      user_id: user.id,
      title: input.title,
      body: input.body,
      event_key: input.event_key,
      project_id: input.project_id,
      entity_type: input.entity_type,
      entity_id: input.entity_id,
      href: input.href,
      channels,
    });
    if (channels.includes("email") && user.email) {
      await queueEmail({
        org_id: input.org_id,
        to_email: user.email,
        to_name: user.full_name,
        subject: `[EdgeProjects] ${input.title}`,
        html: `<p>${escapeHtml(input.body)}</p><p><a href="${absoluteLink(input.href)}">Open</a></p>`,
        template_key: input.event_key.replace(/\./g, "_"),
        meta: { entity_id: input.entity_id },
      });
    }
  }
}
