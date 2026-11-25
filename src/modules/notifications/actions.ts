"use server";

import { requireSession } from "@/modules/auth/actions";
import {
  getPrefs,
  savePrefs,
  type UserNotificationPrefs,
} from "@/modules/notifications/rules";
import {
  listNotifications,
  markAllRead,
  markRead,
  unreadCount,
} from "@/modules/notifications/store";

export async function listInboxAction() {
  const session = await requireSession();
  return {
    items: listNotifications(session.sub, 100),
    unread: unreadCount(session.sub),
  };
}

export async function markNotificationReadAction(id: string) {
  const session = await requireSession();
  markRead(id, session.sub);
  return { ok: true as const, unread: unreadCount(session.sub) };
}

export async function markAllNotificationsReadAction() {
  const session = await requireSession();
  markAllRead(session.sub);
  return { ok: true as const };
}

export async function getNotificationPrefsAction() {
  const session = await requireSession();
  return getPrefs(session.sub);
}

export async function saveNotificationPrefsAction(
  patch: Partial<UserNotificationPrefs>
) {
  const session = await requireSession();
  return savePrefs(session.sub, patch);
}
