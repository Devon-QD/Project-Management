/**
 * Where toast click / bell / inbox row click navigates.
 *
 * Switch on `event_key` so new routes can land here without rewriting callers.
 * `member.added` / `member.removed` → project Overview (sibling Team route
 * does not live here). `mention.created` → task drawer on Tasks/Schedule.
 */

export type NotificationHrefInput = {
  event_key?: string | null;
  href?: string | null;
  project_id?: string | null;
  entity_type?: string | null;
  entity_id?: string | null;
  /** Task id when `entity_type` is `task_comment` (the comment's parent). */
  parent_id?: string | null;
};

/** Project Overview tab (`/projects/{id}` — not `/overview`). */
export function projectOverviewHref(projectId: string) {
  return `/projects/${projectId}`;
}

function asUrl(href: string) {
  return new URL(href, "http://pm-tu.invalid");
}

/** Existing Tasks or Schedule drawer deep link (`?task=`). */
export function existingTaskDeepLink(href: string | null | undefined) {
  if (!href) return null;
  try {
    const u = asUrl(href);
    if (!u.searchParams.get("task")) return null;
    if (/\/(tasks|schedule)\/?$/.test(u.pathname)) return href;
  } catch {
    return null;
  }
  return null;
}

/** Digest / filter links that list attention work but do not open one task. */
export function isAttentionQueueHref(href: string | null | undefined) {
  if (!href) return false;
  try {
    const u = asUrl(href);
    return (
      u.searchParams.get("due") === "attention" && !u.searchParams.get("task")
    );
  } catch {
    return false;
  }
}

/** Tasks drawer deep link for a concrete task entity. */
export function taskEntityDeepLink(
  projectId: string,
  taskId: string,
  highlight?: string | null
) {
  return taskDrawerHref(projectId, taskId, highlight);
}

function isProjectOverview(href: string, projectId: string) {
  try {
    const u = asUrl(href);
    return u.pathname === `/projects/${projectId}` && !u.search && !u.hash;
  } catch {
    return href === `/projects/${projectId}`;
  }
}

function taskDrawerHref(
  projectId: string,
  taskId: string,
  highlight?: string | null
) {
  const q = new URLSearchParams({ task: taskId });
  if (highlight) q.set("highlight", highlight);
  return `/projects/${projectId}/tasks?${q.toString()}`;
}

function mentionCreatedHref(n: NotificationHrefInput): string | null {
  const kept = existingTaskDeepLink(n.href);
  if (kept) return kept;

  const projectId = n.project_id;
  const commentParent =
    n.entity_type === "task_comment" ? n.parent_id : null;
  const taskId =
    commentParent || (n.entity_type === "task" ? n.entity_id : null) || null;

  if (projectId && taskId) {
    const highlight =
      n.entity_type === "task_comment" && n.entity_id
        ? `comment-${n.entity_id}`
        : n.entity_type === "task"
          ? "task-description"
          : null;
    return taskDrawerHref(projectId, taskId, highlight);
  }

  if (n.href && projectId && isProjectOverview(n.href, projectId)) {
    return projectId ? `/projects/${projectId}/tasks` : n.href;
  }
  return n.href ?? (projectId ? `/projects/${projectId}/tasks` : null);
}

function taskEntityHref(n: NotificationHrefInput): string | null {
  const kept = existingTaskDeepLink(n.href);
  if (kept) return kept;

  const projectId = n.project_id;
  if (!projectId) return n.href ?? null;

  if (n.entity_type === "task" && n.entity_id) {
    return taskDrawerHref(projectId, n.entity_id);
  }
  if (n.entity_type === "task_comment" && n.parent_id) {
    return taskDrawerHref(
      projectId,
      n.parent_id,
      n.entity_id ? `comment-${n.entity_id}` : null
    );
  }
  return n.href ?? null;
}

export function resolveNotificationHref(
  n: NotificationHrefInput
): string | null {
  switch (n.event_key) {
    case "member.added":
    case "member.removed":
      return n.project_id ? projectOverviewHref(n.project_id) : n.href ?? null;
    case "mention.created":
      return mentionCreatedHref(n);
    case "task.overdue_digest":
    case "task.updated":
      return taskEntityHref(n);
    default:
      return taskEntityHref(n);
  }
}
