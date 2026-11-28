import {
  isRegisteredLiveAlert,
  removeAlertsMatching,
} from "@/modules/announcements/store";
import { removeMentionsMatching } from "@/modules/mentions/store";
import { entityTypeAliases } from "@/modules/notifications/entity-aliases";
import {
  isRegisteredLiveNotification,
  removeNotificationsMatching,
} from "@/modules/notifications/store";

export type DismissTarget = {
  entityType?: string;
  entityId?: string;
  projectId?: string;
  userId?: string;
};

function hrefMatches(
  href: string | null | undefined,
  entityType: string,
  entityId: string
) {
  if (!href) return false;
  const type = entityType.trim().toLowerCase();
  if (type === "project") {
    return (
      href === `/projects/${entityId}` ||
      href.startsWith(`/projects/${entityId}/`) ||
      href.startsWith(`/projects/${entityId}?`)
    );
  }
  if (type === "task") {
    return (
      href.includes(`task=${entityId}`) ||
      href.includes(`/tasks/${entityId}`)
    );
  }
  return href.includes(entityId);
}

function notificationMatches(n: {
  entity_type: string | null;
  entity_id: string | null;
  project_id: string | null;
  user_id: string;
  href?: string | null;
}, target: DismissTarget) {
  if (target.userId && n.user_id === target.userId) return true;
  if (target.projectId && n.project_id === target.projectId) return true;
  if (target.entityType && target.entityId) {
    const aliases = entityTypeAliases(target.entityType);
    if (
      n.entity_id === target.entityId &&
      n.entity_type &&
      aliases.includes(n.entity_type)
    ) {
      return true;
    }
    if (target.entityType === "project" && n.project_id === target.entityId) {
      return true;
    }
    if (hrefMatches(n.href, target.entityType, target.entityId)) return true;
  }
  return false;
}

/**
 * Drop in-app notices for one person on one project (team remove).
 * Does not wipe that person's other projects, or other members' project notices.
 * Mention rows on this project for that person go too so My Work/bell stay clean.
 */
export function dismissMemberNotices(userId: string, projectId: string) {
  const notifications = removeNotificationsMatching(
    (n) => n.user_id === userId && n.project_id === projectId
  );
  const mentions = removeMentionsMatching(
    (m) => m.mentioned_user_id === userId && m.project_id === projectId
  );
  return {
    notifications: notifications.length,
    alerts: 0,
    mentions: mentions.length,
  };
}

/** Delete matching in-app notifications, in-record alerts, and mention rows. */
export function dismissLinkedNotices(target: DismissTarget) {
  const notifications = removeNotificationsMatching((n) =>
    notificationMatches(n, target)
  );
  const alerts = removeAlertsMatching((a) => {
    if (target.entityType && target.entityId) {
      const aliases = entityTypeAliases(target.entityType);
      if (a.entity_id === target.entityId && aliases.includes(a.entity_type)) {
        return true;
      }
    }
    return false;
  });
  const mentions = removeMentionsMatching((m) => {
    if (target.userId && m.mentioned_user_id === target.userId) return true;
    if (target.projectId && m.project_id === target.projectId) return true;
    if (target.entityType && target.entityId) {
      const aliases = entityTypeAliases(target.entityType);
      if (m.source_id === target.entityId && aliases.includes(m.source_type)) {
        return true;
      }
      if (m.parent_id === target.entityId && aliases.includes(m.parent_type ?? "")) {
        return true;
      }
    }
    return false;
  });
  return {
    notifications: notifications.length,
    alerts: alerts.length,
    mentions: mentions.length,
  };
}

/** Drop stored rows whose target is missing or has deleted_at set. */
export function sweepOrphanNotices() {
  const notifications = removeNotificationsMatching(
    (n) => !isRegisteredLiveNotification(n)
  );
  const alerts = removeAlertsMatching((a) => !isRegisteredLiveAlert(a));
  const mentions = removeMentionsMatching((m) => {
    if (m.project_id && !isRegisteredLiveNotification({ project_id: m.project_id })) {
      return true;
    }
    if (
      m.source_type &&
      m.source_id &&
      !isRegisteredLiveNotification({
        entity_type: m.source_type,
        entity_id: m.source_id,
        project_id: m.project_id,
      })
    ) {
      return true;
    }
    return false;
  });
  return {
    notifications: notifications.length,
    alerts: alerts.length,
    mentions: mentions.length,
  };
}
