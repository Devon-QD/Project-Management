"use server";

/**
 * "Since your last visit" on a project (1.54.0): the task change notices this
 * person has not read yet for one project. Reading them here marks them read
 * in the bell too, so a notice is never news twice.
 */
import { listLocalUsers } from "@/lib/auth/local-users";
import { canViewProject } from "@/lib/permissions/project-acl";
import { reloadSqlCollections } from "@/lib/persistence/sync";
import { requireSession } from "@/modules/auth/actions";
import { resolveNotificationHref } from "@/modules/notifications/notification-href";
import { listUnreadForProject, markManyRead } from "@/modules/notifications/store";
import { isTaskChangeEvent } from "@/modules/notifications/task-change-model";
import "@/modules/notifications/targets";
import { commitBeforeReply } from "@/lib/persistence/request";

export type ProjectChangeItem = {
  id: string;
  event_key: string;
  title: string;
  body: string;
  href: string | null;
  created_at: string;
  project_id: string | null;
  entity_type: string | null;
  entity_id: string | null;
  actor_name: string | null;
};

const SHOWN = 30;

export async function projectChangesAction(projectId: string): Promise<{
  items: ProjectChangeItem[];
  total: number;
  /** Tasks with unread change notices (row dots in Tasks and Gantt). */
  taskIds: string[];
}> {
  const session = await requireSession();
  if (!projectId || !canViewProject(session, projectId)) return { items: [], total: 0, taskIds: [] };
  // Another worker may have written the notice.
  await reloadSqlCollections(new Set(["notifications"]));
  const rows = listUnreadForProject(session.sub, projectId, (n) => isTaskChangeEvent(n.event_key));
  const names = new Map(listLocalUsers().map((u) => [u.id, u.full_name]));
  const taskIds = new Set<string>();
  for (const n of rows) {
    if (n.entity_type === "task" && n.entity_id) taskIds.add(n.entity_id);
    const tasks = (n.meta?.tasks as { id?: string }[] | undefined) ?? [];
    for (const t of tasks) if (t.id) taskIds.add(t.id);
  }
  return {
    total: rows.length,
    taskIds: [...taskIds],
    items: rows.slice(0, SHOWN).map((n) => ({
      id: n.id,
      event_key: n.event_key,
      title: n.title,
      body: n.body,
      href: resolveNotificationHref(n) ?? n.href ?? null,
      created_at: n.created_at,
      project_id: n.project_id,
      entity_type: n.entity_type,
      entity_id: n.entity_id,
      actor_name: n.actor_id ? (names.get(n.actor_id) ?? null) : null,
    })),
  };
}

/** "Mark all seen": every unread task change notice on this project. */
export async function markProjectChangesSeenAction(projectId: string) {
  const session = await requireSession();
  if (!projectId) return { ok: true as const, marked: 0 };
  const ids = listUnreadForProject(session.sub, projectId, (n) => isTaskChangeEvent(n.event_key)).map(
    (n) => n.id
  );
  const marked = markManyRead(ids, session.sub);
  await commitBeforeReply(session);
  return { ok: true as const, marked };
}
