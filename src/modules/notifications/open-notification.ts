"use client";

import { toast } from "sonner";

import { markNotificationReadAction } from "@/modules/notifications/actions";
import {
  resolveNotificationHref,
  type NotificationHrefInput,
} from "@/modules/notifications/notification-href";

export { resolveNotificationHref } from "@/modules/notifications/notification-href";

/** Persist read immediately, then open the source. Do not wait for Mark read. */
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
  if (!input.readAt) {
    await markNotificationReadAction(input.id);
  }
  toast.dismiss(input.id);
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
  if (input.pathname && target.pathname === input.pathname) {
    window.location.assign(href);
  } else {
    input.router.push(href);
  }
  return { unreadMarked: !input.readAt };
}
