import { queueTalk } from "@/lib/live/talk";
import { persistentArray, touch } from "@/lib/persistence/state";

function randomUUID() {
  return globalThis.crypto.randomUUID();
}

export type MentionSourceType =
  | "task"
  | "task_comment"
  | "rfi"
  | "meeting"
  | "daily_log"
  | "announcement"
  | "drawing_pin"
  | "report"
  | "handover_note";

export type Mention = {
  id: string;
  org_id: string;
  source_type: MentionSourceType;
  source_id: string;
  /** Container the source lives in (e.g. the task a comment belongs to). */
  parent_type: string | null;
  parent_id: string | null;
  project_id: string | null;
  mentioned_user_id: string;
  author_id: string;
  source_label: string;
  /** Token-preserving excerpt, rendered with live names. */
  snippet: string;
  href: string;
  notification_id: string | null;
  created_at: string;
  read_at: string | null;
};

const mentions: Mention[] = persistentArray<Mention>("mentions", () => []);

export function addMention(
  input: Omit<Mention, "id" | "created_at" | "read_at" | "notification_id">
) {
  const row: Mention = {
    ...input,
    id: randomUUID(),
    notification_id: null,
    created_at: new Date().toISOString(),
    read_at: null,
  };
  mentions.push(row);
  touch("mentions");
  return row;
}

export function setMentionNotification(id: string, notificationId: string) {
  const row = mentions.find((m) => m.id === id);
  if (row) {
    row.notification_id = notificationId;
    touch("mentions");
  }
}

export function hasMention(
  sourceType: MentionSourceType,
  sourceId: string,
  userId: string
) {
  return mentions.some(
    (m) =>
      m.source_type === sourceType &&
      m.source_id === sourceId &&
      m.mentioned_user_id === userId
  );
}

export function listMentionsForUser(userId: string, limit = 50) {
  return mentions
    .filter((m) => m.mentioned_user_id === userId)
    .slice(-limit)
    .reverse();
}

/** Every unread mention of this person (Inbox → Needs my input). */
export function listUnreadMentionsFor(userId: string) {
  return mentions.filter((m) => m.mentioned_user_id === userId && !m.read_at);
}

export function getMention(id: string) {
  return mentions.find((m) => m.id === id) ?? null;
}

/** Mark one of this person's mentions read; null when it is not theirs. */
export function markMentionRead(
  id: string,
  userId: string,
  at: string = new Date().toISOString()
) {
  const row = mentions.find((m) => m.id === id && m.mentioned_user_id === userId);
  if (!row) return null;
  if (!row.read_at) {
    row.read_at = at;
    touch("mentions");
    // Their other tabs and devices drop it from Needs my input (1.20.0).
    queueTalk({
      kind: "inbox",
      scope: "personal",
      orgId: row.org_id,
      projectId: null,
      taskId: null,
      entityId: null,
      actorId: userId,
      userIds: [userId],
    });
  }
  return row;
}

export function mentionsByNotificationIds(ids: string[]) {
  const set = new Set(ids);
  const out = new Map<string, Mention>();
  for (const m of mentions) {
    if (m.notification_id && set.has(m.notification_id)) {
      out.set(m.notification_id, m);
    }
  }
  return out;
}

export function markMentionsReadByNotification(
  userId: string,
  notificationId: string | null
) {
  const now = new Date().toISOString();
  let changed = false;
  for (const m of mentions) {
    if (m.mentioned_user_id !== userId || m.read_at) continue;
    if (notificationId === null || m.notification_id === notificationId) {
      m.read_at = now;
      changed = true;
    }
  }
  if (changed) touch("mentions");
}

export function findMentionBySource(sourceType: string, sourceId: string) {
  return (
    mentions.find(
      (m) => m.source_type === sourceType && m.source_id === sourceId
    ) ?? null
  );
}

export function removeMentionsMatching(
  pred: (m: Mention) => boolean
): Mention[] {
  const removed: Mention[] = [];
  for (let i = mentions.length - 1; i >= 0; i--) {
    const row = mentions[i]!;
    if (!pred(row)) continue;
    mentions.splice(i, 1);
    removed.push(row);
  }
  if (removed.length) touch("mentions");
  return removed;
}
