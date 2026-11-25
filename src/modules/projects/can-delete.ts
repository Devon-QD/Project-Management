import type { SessionPayload } from "@/lib/auth/session";
import { hasPermission } from "@/lib/permissions/check";
import type { Project } from "@/modules/projects/store";

/** Creator may delete own projects; Admin (projects.delete) may delete any. */
export function canDeleteProject(
  session: SessionPayload,
  project: Project
): boolean {
  if (project.created_by === session.sub) return true;
  return hasPermission(session, "projects.delete");
}
