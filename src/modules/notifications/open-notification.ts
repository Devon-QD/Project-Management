"use client";

import { toast } from "sonner";

import { markNotificationReadAction } from "@/modules/notifications/actions";
import {
  resolveNotificationHref,
  type NotificationHrefInput,
} from "@/modules/notifications/notification-href";

export { resolveNotificationHref } from "@/modules/notifications/notification-href";

/**
 * Mark read (fast in-memory; SQL flush via after()), then open the source.
 * Awaiting the action keeps the POST from being aborted by navigate/reload;
 * the action itself must not await flushPersistence (that hung navigation).
 */
export async function openNotification(input: {
  id: string;
  href?: string | null;
  event_key?: string | null;
  project_id?: string | null;
  entity_type?: string | null;
  entity_id?: string | null;
  parent_id?: string | null;
  readAt?: string | null;
  pathname?: string | null;
  router: { push: (href: string) => void };
}) {
  toast.dismiss(input.id);
  if (!input.readAt) {
    await markNotificationReadAction(input.id);
  }
  const href = resolveNotificationHref({
    event_key: input.event_key,
    href: input.href,
    project_id: input.project_id,
    entity_type: input.entity_type,
    entity_id: input.entity_id,
    parent_id: input.parent_id,
  } satisfies NotificationHrefInput);
  if (!href) return { unreadMarked: !input.readAt };
  const target = new URL(href, window.location.origin);
  const samePath = input.pathname && target.pathname === input.pathname;
  const sameHref =
    typeof window !== "undefined" &&
    `${window.location.pathname}${window.location.search}` ===
      `${target.pathname}${target.search}`;
  if (samePath || sameHref) {
    window.location.assign(href);
  } else {
    input.router.push(href);
  }
  return { unreadMarked: !input.readAt };
}
