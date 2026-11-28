"use server";

import { requireSession } from "@/modules/auth/actions";
import { mentionDirectory } from "@/modules/mentions/directory";
import { mentionableUserIdsForProject } from "@/modules/mentions/scope";
import { getProject } from "@/modules/projects/store";

export async function mentionDirectoryAction() {
  const session = await requireSession();
  return mentionDirectory(session.org_id);
}

/** User ids the @ picker may offer: project team plus org Admins. */
export async function mentionScopeAction(projectId: string) {
  const session = await requireSession();
  const project = getProject(projectId);
  if (!project || project.org_id !== session.org_id) return [];
  return mentionableUserIdsForProject(projectId, session.org_id);
}
