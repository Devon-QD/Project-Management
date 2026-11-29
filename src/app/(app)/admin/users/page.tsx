import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { hasPermission } from "@/lib/permissions/check";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireSession } from "@/modules/auth/actions";
import { listUsersAction } from "@/modules/users/actions";
import { listRoleNames } from "@/modules/users/roles-store";
import { UsersAdminClient } from "@/modules/users/users-admin-client";

export default async function AdminUsersPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "users.view", "/settings");
  const users = await listUsersAction();

  return (
    <PageShell width="wide">
      <PageHeader
        title="Users"
        description="Create people with an email and password. Invite email is optional. Assign one or more roles (permissions combine). Edit names, roles, and passwords from the panel. Delete uses a red confirm — the last admin and your signed-in account stay guarded."
        backHref="/settings"
        crumbs={[
          { label: "Settings", href: "/settings" },
          { label: "Users" },
        ]}
      />
      <UsersAdminClient
        initialUsers={users}
        roles={listRoleNames()}
        canInvite={hasPermission(session, "users.create")}
        canEdit={hasPermission(session, "users.edit")}
        canManage={hasPermission(session, "users.manage")}
        canDelete={hasPermission(session, "users.delete")}
        currentUserId={session.sub}
      />
    </PageShell>
  );
}
