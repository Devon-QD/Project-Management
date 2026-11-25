import { PageHeader } from "@/components/page-header";
import { SYSTEM_ROLES } from "@/lib/permissions";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { listUsersAction } from "@/modules/users/actions";
import { UsersAdminClient } from "@/modules/users/users-admin-client";

export default async function AdminUsersPage() {
  const session = await requireSession();
  await requirePermission(session, "users.view");
  const users = await listUsersAction();

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title="Users"
        description="Invite, manage roles, and unlock accounts."
      />
      <UsersAdminClient
        initialUsers={users}
        roles={[...SYSTEM_ROLES]}
        canManage={session.role_name === "Admin"}
      />
    </div>
  );
}
