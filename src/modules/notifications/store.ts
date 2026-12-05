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
