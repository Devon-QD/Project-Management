"use server";

import { resolveLiveProject } from "@/lib/live/resolve-project";
import { canViewProject } from "@/lib/permissions/project-acl";
import { reloadSqlCollections } from "@/lib/persistence/sync";
import { requireSession } from "@/modules/auth/actions";
import { mentionDirectory } from "@/modules/mentions/directory";
import { mentionableUsersForProject } from "@/modules/mentions/scope";

export async function mentionDirectoryAction() {
  const session = await requireSession();
  await reloadSqlCollections(new Set(["users"]), { force: true });
  return mentionDirectory(session.org_id);
}

/** People the @ picker may offer: project team plus org Admins. */
export async function mentionScopeAction(projectId: string) {
  const session = await requireSession();
  const project = await resolveLiveProject(projectId);
  if (!project) return [];
  if (!canViewProject(session, projectId)) return [];
  await reloadSqlCollections(new Set(["users", "project_members"]), {
    force: true,
  });
  return mentionableUsersForProject(projectId, session.org_id);
}
