import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { hasPermission } from "@/lib/permissions/check";
import { SYSTEM_ROLES } from "@/lib/permissions";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireSession } from "@/modules/auth/actions";
import { listUsersAction } from "@/modules/users/actions";
import { UsersAdminClient } from "@/modules/users/users-admin-client";

export default async function AdminUsersPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "users.view", "/settings");
  const users = await listUsersAction();

  return (
    <PageShell>
      <PageHeader
        title="Users"
        description="Invite, edit names, manage roles, and set or reset passwords."
        backHref="/settings"
        crumbs={[
          { label: "Settings", href: "/settings" },
          { label: "Users" },
        ]}
      />
      <UsersAdminClient
        initialUsers={users}
        roles={[...SYSTEM_ROLES]}
        canInvite={hasPermission(session, "users.create")}
        canEdit={hasPermission(session, "users.edit")}
        canManage={hasPermission(session, "users.manage")}
      />
    </PageShell>
  );
}
