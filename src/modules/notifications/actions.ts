"use server";

import { flushPersistence } from "@/lib/persistence/sync";
import { requireSession } from "@/modules/auth/actions";
import { markMentionsReadByNotification } from "@/modules/mentions/store";
import { notificationFeed } from "@/modules/notifications/feed";
import {
  getPrefs,
  savePrefs,
  type UserNotificationPrefs,
} from "@/modules/notifications/rules";
import {
  markAllRead,
  markRead,
  unreadCount,
} from "@/modules/notifications/store";
import "@/modules/notifications/targets";

export async function listInboxAction() {
  const session = await requireSession();
  return notificationFeed(session.sub, 100);
}

export async function markNotificationReadAction(id: string) {
  const session = await requireSession();
  if (markRead(id, session.sub)) {
    markMentionsReadByNotification(session.sub, id);
    // Do not await flushPersistence here — it can queue behind live sync and
    // block openNotification → navigate. requireSession already schedules an
    // after() flush via trackRequestForPersistence once this action returns.
  }
  return { ok: true as const, unread: unreadCount(session.sub) };
}

export async function markAllNotificationsReadAction() {
  const session = await requireSession();
  markAllRead(session.sub);
  markMentionsReadByNotification(session.sub, null);
  await flushPersistence(null);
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
  const prefs = savePrefs(session.sub, patch);
  await flushPersistence(null);
  return prefs;
}
