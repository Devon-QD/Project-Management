import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { hasPermission } from "@/lib/permissions/check";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireSession } from "@/modules/auth/actions";
import { listRolesAction } from "@/modules/users/actions";
import { RolesAdminClient } from "@/modules/users/roles-admin-client";

export default async function AdminRolesPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "roles.view", "/settings");
  const roles = await listRolesAction();

  return (
    <PageShell width="wide">
      <PageHeader
        title="Roles & permissions"
        description="Collapsible by module. Edit a role’s name and grants — people on that role keep it. New app features appear here as soon as they ship."
        backHref="/settings"
        crumbs={[
          { label: "Settings", href: "/settings" },
          { label: "Roles" },
        ]}
      />
      <RolesAdminClient
        initialRoles={roles.map((r) => ({
          id: r.id!,
          name: r.name,
          system_key: r.system_key,
          is_system: r.is_system,
          default_scope: r.default_scope,
          user_count: r.user_count,
          permissions: r.permissions,
        }))}
        canEdit={hasPermission(session, "roles.edit")}
        canManage={hasPermission(session, "roles.manage")}
      />
    </PageShell>
  );
}
