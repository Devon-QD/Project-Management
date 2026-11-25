import { randomUUID } from "node:crypto";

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
  channels: NotificationChannel[];
  read_at: string | null;
  created_at: string;
};

const notifications: AppNotification[] = [];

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
  return row;
}

export function listNotifications(userId: string, limit = 50) {
  return notifications
    .filter((n) => n.user_id === userId)
    .slice(-limit)
    .reverse();
}

export function unreadCount(userId: string) {
  return notifications.filter((n) => n.user_id === userId && !n.read_at).length;
}

export function markRead(id: string, userId: string) {
  const n = notifications.find((x) => x.id === id && x.user_id === userId);
  if (n) n.read_at = new Date().toISOString();
  return n;
}

export function markAllRead(userId: string) {
  for (const n of notifications) {
    if (n.user_id === userId && !n.read_at) n.read_at = new Date().toISOString();
  }
}
