import "server-only";

import { listLocalUsers } from "@/lib/auth/local-users";
import type { SessionPayload } from "@/lib/auth/session";
import { queueEmail } from "@/lib/email/send";
import { emitEvent } from "@/lib/events/emit";
import { roleHasPermission } from "@/lib/permissions/matrix";
import { canViewProject } from "@/lib/permissions/project-acl";
import {
  mentionSnippet,
  mentionsToPlain,
  parseMentionIds,
} from "@/lib/mentions/tokens";
import {
  addMention,
  hasMention,
  setMentionNotification,
  type Mention,
  type MentionSourceType,
} from "@/modules/mentions/store";
import { resolveChannels } from "@/modules/notifications/rules";
import { pushNotification } from "@/modules/notifications/store";

export const SOURCE_LABELS: Record<MentionSourceType, string> = {
  task: "task",
  task_comment: "a comment on",
  rfi: "RFI",
  meeting: "meeting",
  daily_log: "daily log",
  announcement: "announcement",
  drawing_pin: "markup",
  report: "project report",
};

/** "a comment on task “Pour slab”" / "RFI “RFI-003 Rebar”". */
export function describeMentionSource(
  sourceType: MentionSourceType,
  label: string
) {
  if (sourceType === "task_comment") return `a comment on task “${label}”`;
  return `${SOURCE_LABELS[sourceType]} “${label}”`;
}

export function mentionHref(input: {
  source_type: MentionSourceType;
  source_id: string;
  project_id: string | null;
  parent_id?: string | null;
}) {
  const p = input.project_id ? `/projects/${input.project_id}` : "";
  const hl = (id: string) => `highlight=${encodeURIComponent(id)}`;
  switch (input.source_type) {
    case "task":
      return `${p}/tasks?task=${input.source_id}&${hl("task-description")}`;
    case "task_comment":
      return `${p}/tasks?task=${input.parent_id}&${hl(`comment-${input.source_id}`)}`;
    case "rfi":
      return `${p}/control?tab=rfis&${hl(`rfi-${input.source_id}`)}`;
    case "meeting":
      return `${p}/control?tab=meetings&${hl(`meeting-${input.source_id}`)}`;
    case "drawing_pin":
      return `${p}/control?tab=markups&${hl(`pin-${input.source_id}`)}`;
    case "daily_log":
      return `${p}/field/daily-logs?${hl(`log-${input.source_id}`)}`;
    case "report":
      return `${p}/reports?run=${input.source_id}&${hl(`report-text-${input.source_id}`)}`;
    case "announcement":
      return `/announcements?${hl(`announcement-${input.source_id}`)}`;
  }
}

function escapeHtml(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function liveUserName(userId: string) {
  return listLocalUsers().find((u) => u.id === userId)?.full_name ?? null;
}

/**
 * Parse `@[Name](userId)` tokens out of saved text and alert each newly
 * mentioned, active user in the author's org (never the author). Mentions
 * already recorded for the same source are skipped, so re-saving an edited
 * description only alerts people who were added.
 */
export async function processMentions(input: {
  session: SessionPayload;
  source_type: MentionSourceType;
  source_id: string;
  source_label: string;
  text: string;
  project_id: string | null;
  parent_type?: string | null;
  parent_id?: string | null;
  /** Only alert people whose role can open the source (e.g. `reports.view`). */
  requiredPermission?: string;
}): Promise<Mention[]> {
  const ids = parseMentionIds(input.text);
  if (ids.length === 0) return [];
  const users = listLocalUsers();
  const href = mentionHref(input);
  const where = describeMentionSource(input.source_type, input.source_label);
  const created: Mention[] = [];

  for (const userId of ids) {
    if (userId === input.session.sub) continue;
    const user = users.find((u) => u.id === userId);
    if (!user || user.status !== "active") continue;
    if (user.org_id !== input.session.org_id) continue;
    if (
      input.requiredPermission &&
      !roleHasPermission(user.role_name, input.requiredPermission)
    ) {
      continue;
    }
    if (
      input.project_id &&
      !canViewProject(
        {
          sub: user.id,
          role_name: user.role_name,
          role_id: user.role_id,
        },
        input.project_id
      )
    ) {
      continue;
    }
    if (hasMention(input.source_type, input.source_id, userId)) continue;

    const snippet = mentionSnippet(input.text, 160, userId);
    const mention = addMention({
      org_id: input.session.org_id,
      source_type: input.source_type,
      source_id: input.source_id,
      parent_type: input.parent_type ?? null,
      parent_id: input.parent_id ?? null,
      project_id: input.project_id,
      mentioned_user_id: userId,
      author_id: input.session.sub,
      source_label: input.source_label,
      snippet,
      href,
    });

    const channels = resolveChannels("mention.created", userId);
    const notification = pushNotification({
      org_id: input.session.org_id,
      user_id: userId,
      title: `${input.session.full_name} mentioned you in ${where}`,
      body: snippet,
      event_key: "mention.created",
      project_id: input.project_id,
      entity_type: input.source_type,
      entity_id: input.source_id,
      href,
      channels,
    });
    setMentionNotification(mention.id, notification.id);

    await emitEvent({
      session: input.session,
      org_id: input.session.org_id,
      event_key: "mention.created",
      entity_type: input.source_type,
      entity_id: input.source_id,
      project_id: input.project_id,
      payload: {
        mention_id: mention.id,
        mentioned_user_id: userId,
        mentioned_user_name: user.full_name,
        source_label: input.source_label,
      },
    });

    if (channels.includes("email")) {
      const base = (
        process.env.NEXT_PUBLIC_APP_URL ?? "http://127.0.0.1:3000"
      ).replace(/\/$/, "");
      const plain = mentionsToPlain(snippet, liveUserName);
      await queueEmail({
        org_id: input.session.org_id,
        to_email: user.email,
        to_name: user.full_name,
        subject: `[EdgeProjects] ${input.session.full_name} mentioned you in ${where}`,
        html: `<p><strong>${escapeHtml(input.session.full_name)}</strong> mentioned you in ${escapeHtml(where)}:</p><blockquote>${escapeHtml(plain)}</blockquote><p><a href="${escapeHtml(base + href)}">Open in EdgeProjects</a></p>`,
        template_key: "mention",
        meta: { mention_id: mention.id, href },
      });
    }

    created.push(mention);
  }
  return created;
}
