import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { PageHeader } from "@/components/page-header";
import { requireSession } from "@/modules/auth/actions";
import { listRolesAction } from "@/modules/users/actions";

export default async function AdminRolesPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "roles.view", "/settings");
  const roles = await listRolesAction();

  const allKeys = Array.from(
    new Set(roles.flatMap((r) => r.permissions.map((p) => p.key)))
  ).sort();

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title="Roles & permissions"
        description="System role matrix. Admin has full access; others follow §9.3 defaults."
      />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-xs">
          <thead>
            <tr className="border-b">
              <th className="sticky left-0 bg-background py-2 pr-3">Permission</th>
              {roles.map((r) => (
                <th key={r.name} className="px-2 py-2 text-center">
                  {r.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {allKeys.map((key) => (
              <tr key={key} className="border-b">
                <td className="sticky left-0 bg-background py-1.5 pr-3 font-mono">
                  {key}
                </td>
                {roles.map((r) => {
                  const hit = r.permissions.find((p) => p.key === key);
                  return (
                    <td key={r.name} className="px-2 py-1.5 text-center">
                      {hit ? (hit.scope === "all" ? "✓" : hit.scope) : "—"}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
