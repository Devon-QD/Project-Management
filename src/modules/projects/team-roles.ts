/** Project-team roles. `pm` can manage the team (add/remove). */
export const PROJECT_TEAM_ROLES = ["pm", "member", "viewer"] as const;
export type ProjectTeamRole = (typeof PROJECT_TEAM_ROLES)[number];

export const PROJECT_ROLE_LABELS: Record<ProjectTeamRole, string> = {
  pm: "PM",
  member: "Member",
  viewer: "Viewer",
};

/** Construction-PM default: the last remaining PM cannot be removed. */
export const MANAGING_PROJECT_ROLE: ProjectTeamRole = "pm";

export type TeamRoleMember = {
  id: string;
  project_id: string;
  project_role: string;
};

export function isProjectTeamRole(role: string): role is ProjectTeamRole {
  return (PROJECT_TEAM_ROLES as readonly string[]).includes(role);
}

export function isManagingProjectRole(role: string) {
  return role.trim().toLowerCase() === MANAGING_PROJECT_ROLE;
}

export function projectRoleLabel(role: string) {
  const key = role.trim().toLowerCase();
  if (isProjectTeamRole(key)) return PROJECT_ROLE_LABELS[key];
  return role.trim() || "Member";
}

export function managingMemberCount(members: TeamRoleMember[]) {
  return members.filter((m) => isManagingProjectRole(m.project_role)).length;
}

/** Why this member cannot be removed, or null if removal is allowed. */
export function memberRemovalBlock(
  member: TeamRoleMember,
  members: TeamRoleMember[]
): "last_pm" | null {
  if (!isManagingProjectRole(member.project_role)) return null;
  const others = members.filter(
    (m) => m.id !== member.id && isManagingProjectRole(m.project_role)
  );
  return others.length === 0 ? "last_pm" : null;
}
