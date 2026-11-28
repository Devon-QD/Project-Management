import type { SessionPayload } from "@/lib/auth/session";
import { ROLE_IDS } from "@/lib/permissions";
import {
  isTeamWriteKey,
  isWritePermissionKey,
} from "@/lib/permissions/project-acl-keys";
import {
  listProjectMembers,
  listProjectMembershipsForUser,
} from "@/modules/projects/store";
import {
  isProjectTeamRole,
  type ProjectTeamRole,
} from "@/modules/projects/team-roles";

export type ProjectAclSession = Pick<
  SessionPayload,
  "sub" | "role_name" | "role_id"
>;

export type ProjectAcl = {
  visible: boolean;
  canWrite: boolean;
  teamRole: ProjectTeamRole | null;
  bypass: boolean;
};

/**
 * Org Admin may access a project without membership. Match the stable role
 * id first so a renamed Admin still bypasses and a custom role named
 * "Admin" does not. Empty `role_id` falls back to the display name.
 */
export function orgBypassesProjectMembership(session: ProjectAclSession) {
  if (session.role_id) return session.role_id === ROLE_IDS.Admin;
  return session.role_name === "Admin";
}

export function projectTeamRole(
  projectId: string,
  userId: string
): ProjectTeamRole | null {
  const member = listProjectMembers(projectId).find((m) => m.user_id === userId);
  if (!member) return null;
  return isProjectTeamRole(member.project_role) ? member.project_role : "member";
}

export function projectAcl(
  session: ProjectAclSession,
  projectId: string
): ProjectAcl {
  const bypass = orgBypassesProjectMembership(session);
  const teamRole = projectTeamRole(projectId, session.sub);
  const visible = bypass || teamRole != null;
  return {
    visible,
    canWrite: visible && teamRole !== "viewer",
    teamRole,
    bypass,
  };
}

export function canViewProject(session: ProjectAclSession, projectId: string) {
  return projectAcl(session, projectId).visible;
}

export function canWriteProject(session: ProjectAclSession, projectId: string) {
  return projectAcl(session, projectId).canWrite;
}

/**
 * Combine org keys with project team write. Org Viewer on a Member/PM seat
 * may edit/create; team Viewer stays read-only.
 */
export function permissionAllowedOnProject(opts: {
  key: string;
  orgOk: boolean;
  orgHoldsKey: boolean;
  acl: ProjectAcl;
}): boolean {
  if (!opts.acl.visible) return false;
  if (isWritePermissionKey(opts.key) && !opts.acl.canWrite) return false;
  if (opts.orgOk) return true;
  return !opts.orgHoldsKey && opts.acl.canWrite && isTeamWriteKey(opts.key);
}

/** `null` = org bypass, every project. */
export function visibleProjectIdSet(
  session: ProjectAclSession
): Set<string> | null {
  if (orgBypassesProjectMembership(session)) return null;
  return new Set(
    listProjectMembershipsForUser(session.sub).map((m) => m.project_id)
  );
}

export function filterVisibleProjects<T extends { id: string }>(
  session: ProjectAclSession,
  projects: T[]
): T[] {
  const allowed = visibleProjectIdSet(session);
  if (!allowed) return projects;
  return projects.filter((p) => allowed.has(p.id));
}

export function filterVisibleByProjectId<T extends { project_id: string }>(
  session: ProjectAclSession,
  rows: T[]
): T[] {
  const allowed = visibleProjectIdSet(session);
  if (!allowed) return rows;
  return rows.filter((r) => allowed.has(r.project_id));
}

export function isProjectVisibleTo(
  session: ProjectAclSession,
  projectId: string
) {
  const allowed = visibleProjectIdSet(session);
  return allowed == null || allowed.has(projectId);
}

export { isWritePermissionKey } from "@/lib/permissions/project-acl-keys";
