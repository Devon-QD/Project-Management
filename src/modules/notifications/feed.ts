import "server-only";

import { listLocalUsers } from "@/lib/auth/local-users";
import { mentionsByNotificationIds } from "@/modules/mentions/store";
import { describeMentionSource } from "@/modules/mentions/service";
import {
  isAttentionQueueHref,
  resolveNotificationHref,
} from "@/modules/notifications/notification-href";
import {
  listNotifications,
  unreadCount,
  type AppNotification,
} from "@/modules/notifications/store";
import { primaryOverdueDigestHref } from "@/modules/tasks/overdue-digest-href";
import { getComment } from "@/modules/tasks/store";
import "@/modules/notifications/targets";

const OVERDUE_DIGEST_EVENT = "task.overdue_digest";

export type FeedItem = AppNotification & {
  kind: "mention" | "notification";
  actor: { id: string; name: string; role: string | null } | null;
  parent_id?: string | null;
};

function commentParentId(
  n: AppNotification,
  mentionParentId?: string | null
) {
  if (mentionParentId) return mentionParentId;
  if (n.entity_type === "task_comment" && n.entity_id) {
    return getComment(n.entity_id)?.task_id ?? null;
  }
  return null;
}

function resolvedHref(
  n: AppNotification,
  extra?: { href?: string | null; parent_id?: string | null }
) {
  return resolveNotificationHref({
    event_key: n.event_key,
    href: extra?.href ?? n.href,
    project_id: n.project_id,
    entity_type: n.entity_type,
    entity_id: n.entity_id,
    parent_id: extra?.parent_id ?? commentParentId(n),
  });
}

function withDigestRepair(
  userId: string,
  n: AppNotification,
  href: string | null | undefined,
  cache: { href?: string | null }
) {
  if (
    n.event_key === OVERDUE_DIGEST_EVENT &&
    isAttentionQueueHref(href ?? n.href)
  ) {
    if (cache.href === undefined) {
      cache.href = primaryOverdueDigestHref(userId) ?? null;
    }
    return cache.href ?? href ?? null;
  }
  return href ?? null;
}

/** Notifications with mention titles rebuilt from live user names. */
export function notificationFeed(userId: string, limit = 30) {
  const items = listNotifications(userId, limit);
  const byNotification = mentionsByNotificationIds(items.map((n) => n.id));
  const users = new Map(listLocalUsers().map((u) => [u.id, u]));
  const digestRepair: { href?: string | null } = {};
  const feed: FeedItem[] = items.map((n) => {
    const mention = byNotification.get(n.id);
    if (mention) {
      const author = users.get(mention.author_id);
      const name = author?.full_name ?? n.title.split(" mentioned you")[0]!;
      const parent_id = commentParentId(n, mention.parent_id);
      const href = withDigestRepair(
        userId,
        n,
        resolvedHref(n, {
          href: n.href ?? mention.href,
          parent_id,
        }),
        digestRepair
      );
      return {
        ...n,
        kind: "mention" as const,
        title: `${name} mentioned you in ${describeMentionSource(mention.source_type, mention.source_label)}`,
        href,
        parent_id,
        actor: {
          id: mention.author_id,
          name,
          role: author?.role_name ?? null,
        },
      };
    }
    const parent_id = commentParentId(n);
    const href = withDigestRepair(
      userId,
      n,
      resolvedHref(n, { parent_id }),
      digestRepair
    );
    if (n.event_key === "mention.created") {
      return { ...n, href, parent_id, kind: "mention" as const, actor: null };
    }
    return { ...n, href, kind: "notification" as const, actor: null };
  });
  return { items: feed, unread: unreadCount(userId) };
}
