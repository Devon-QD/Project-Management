import { listLocalUsers } from "@/lib/auth/local-users";
import { orgBypassesProjectMembership } from "@/lib/permissions/project-acl";
import { listProjectMembers } from "@/modules/projects/store";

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
