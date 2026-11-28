import { listLocalUsers } from "@/lib/auth/local-users";
import { orgBypassesProjectMembership } from "@/lib/permissions/project-acl";
import { listProjectMembers } from "@/modules/projects/store";

export type MentionScopePerson = {
  id: string;
  name: string;
  email: string;
  role: string | null;
  member: boolean;
};

/** Team members plus org Admins — the only people the @ picker may offer. */
export function mentionableUserIdsForProject(
  projectId: string,
  orgId: string
): string[] {
  const ids = new Set(
    listProjectMembers(projectId).map((m) => m.user_id)
  );
  for (const user of listLocalUsers()) {
    if (user.org_id !== orgId || user.status !== "active") continue;
    if (
      orgBypassesProjectMembership({
        sub: user.id,
        role_name: user.role_name,
        role_id: user.role_id,
      })
    ) {
      ids.add(user.id);
    }
  }
  return [...ids];
}

/** Active org users on the roster, with names for the @ picker. */
export function mentionableUsersForProject(
  projectId: string,
  orgId: string
): MentionScopePerson[] {
  const ids = new Set(mentionableUserIdsForProject(projectId, orgId));
  const onTeam = new Set(
    listProjectMembers(projectId).map((m) => m.user_id)
  );
  return listLocalUsers()
    .filter(
      (u) =>
        u.org_id === orgId && u.status === "active" && ids.has(u.id)
    )
    .map((u) => ({
      id: u.id,
      name: u.full_name,
      email: u.email,
      role: u.role_name,
      member: onTeam.has(u.id),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
