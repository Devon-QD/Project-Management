import { queueTalk } from "@/lib/live/talk";
import { persistentArray, touch } from "@/lib/persistence/state";
import { notifyNotificationStream } from "@/modules/notifications/sse-hub";

function randomUUID() {
  return globalThis.crypto.randomUUID();
}

export type NotificationChannel = "in_app" | "email" | "toast";

export type AppNotification = {
  id: string;
  org_id: string;
  user_id: string;
  title: string;
  body: string;
  event_key: string;
  project_id: string | null;
  entity_type: string | null;
  entity_id: string | null;
  /** In-app deep link (opens and highlights the source item). */
  href?: string | null;
  channels: NotificationChannel[];
  read_at: string | null;
  created_at: string;
  /** Who made the change (task change notices, 1.54.0); null for system notices. */
  actor_id?: string | null;
  /**
   * Task change notices (1.54.0): the changes told, so a newer edit by the
   * same person can fold into this notice; `emailed` once sent by email (the
   * digest skips it).
   */
  meta?: Record<string, unknown> | null;
};

const notifications: AppNotification[] = persistentArray<AppNotification>("notifications", () => []);

/**
 * Their bell, Inbox and sidebar count refetch as soon as this is saved, on
 * whichever worker holds their live stream (1.20.0).
 */
function announce(userIds: Iterable<string>, orgId: string | null) {
  const ids = [...new Set(userIds)].filter(Boolean);
  if (!ids.length) return;
  queueTalk({
    kind: "inbox",
    scope: "personal",
    orgId,
    projectId: null,
    taskId: null,
    entityId: null,
    actorId: null,
    userIds: ids,
  });
  for (const id of ids) notifyNotificationStream(id);
}

type LiveCheck = (n: {
  project_id?: string | null;
  entity_type?: string | null;
  entity_id?: string | null;
}) => boolean;
let liveCheck: LiveCheck | null = null;

/** Wired from targets.ts so this file never imports domain stores. */
export function registerNotificationLiveCheck(fn: LiveCheck) {
  liveCheck = fn;
}

export function isRegisteredLiveNotification(n: {
  project_id?: string | null;
  entity_type?: string | null;
  entity_id?: string | null;
}) {
  return liveCheck ? liveCheck(n) : true;
}

function liveOnly(rows: AppNotification[]): AppNotification[] {
  return liveCheck ? rows.filter(liveCheck) : rows;
}

export function pushNotification(
  input: Omit<AppNotification, "id" | "created_at" | "read_at">
) {
  const row: AppNotification = {
    ...input,
    id: randomUUID(),
    read_at: null,
    created_at: new Date().toISOString(),
  };
  notifications.push(row);
  touch("notifications");
  announce([row.user_id], row.org_id);
  return row;
}

/**
 * The newest unread notice this person has about `entityId` with `eventKey`
 * from `actorId`, created after `sinceIso` (task change grouping, 1.54.0).
 */
export function findGroupableNotification(input: {
  userId: string;
  eventKey: string;
  entityId: string;
  actorId: string;
  sinceIso: string;
}): AppNotification | null {
  for (let i = notifications.length - 1; i >= 0; i--) {
    const n = notifications[i]!;
    if (n.created_at < input.sinceIso) return null;
    if (
      n.user_id === input.userId &&
      !n.read_at &&
      n.event_key === input.eventKey &&
      n.entity_id === input.entityId &&
      n.actor_id === input.actorId
    ) {
      return n;
    }
  }
  return null;
}

/** Rewrite a notice in place and move it to the top of their feed. */
export function refreshNotification(
  id: string,
  patch: Pick<AppNotification, "title" | "body"> & { meta?: AppNotification["meta"] }
): AppNotification | null {
  const at = notifications.findIndex((n) => n.id === id);
  if (at < 0) return null;
  const [row] = notifications.splice(at, 1);
  const next: AppNotification = {
    ...row!,
    ...patch,
    created_at: new Date().toISOString(),
  };
  notifications.push(next);
  touch("notifications");
  announce([next.user_id], next.org_id);
  return next;
}

/** Remove one notice (a grouped edit put the task back as it was). */
export function removeNotification(id: string) {
  return removeNotificationsMatching((n) => n.id === id).length > 0;
}

/** This person's unread notices on one project (since-last-visit card, 1.54.0). */
export function listUnreadForProject(
  userId: string,
  projectId: string,
  pred: (n: AppNotification) => boolean = () => true
): AppNotification[] {
  return liveOnly(
    notifications.filter(
      (n) => n.user_id === userId && !n.read_at && n.project_id === projectId && pred(n)
    )
  ).reverse();
}

/** Mark several of this person's notices read at once. */
export function markManyRead(ids: Iterable<string>, userId: string): number {
  const want = new Set(ids);
  let orgId: string | null = null;
  let count = 0;
  const now = new Date().toISOString();
  for (const n of notifications) {
    if (n.user_id === userId && !n.read_at && want.has(n.id)) {
      n.read_at = now;
      orgId = n.org_id;
      count += 1;
    }
  }
  if (count) {
    touch("notifications");
    announce([userId], orgId);
  }
  return count;
}

export function listNotifications(userId: string, limit = 50) {
  return liveOnly(notifications.filter((n) => n.user_id === userId))
    .slice(-limit)
    .reverse();
}

export function unreadCount(userId: string) {
  return liveOnly(notifications.filter((n) => n.user_id === userId && !n.read_at))
    .length;
}

export function markRead(id: string, userId: string) {
  const n = notifications.find((x) => x.id === id && x.user_id === userId);
  if (!n || n.read_at) return n ?? null;
  n.read_at = new Date().toISOString();
  touch("notifications");
  announce([userId], n.org_id);
  return n;
}

export function markAllRead(userId: string) {
  let orgId: string | null = null;
  for (const n of notifications) {
    if (n.user_id === userId && !n.read_at) {
      n.read_at = new Date().toISOString();
      orgId = n.org_id;
    }
  }
  if (orgId !== null) {
    touch("notifications");
    announce([userId], orgId);
  }
}

/** All rows including orphans — used by sweep. */
export function listAllNotificationsRaw() {
  return notifications;
}

export function removeNotificationsMatching(
  pred: (n: AppNotification) => boolean
): AppNotification[] {
  const removed: AppNotification[] = [];
  const byOrg = new Map<string, Set<string>>();
  for (let i = notifications.length - 1; i >= 0; i--) {
    const n = notifications[i]!;
    if (!pred(n)) continue;
    notifications.splice(i, 1);
    removed.push(n);
    const users = byOrg.get(n.org_id) ?? new Set<string>();
    users.add(n.user_id);
    byOrg.set(n.org_id, users);
  }
  if (removed.length) {
    touch("notifications");
    for (const [orgId, users] of byOrg) announce(users, orgId);
  }
  return removed;
}
