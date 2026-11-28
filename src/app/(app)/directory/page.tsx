import Link from "next/link";

import { Can } from "@/components/can";
import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { hasPermission } from "@/lib/permissions/check";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireSession } from "@/modules/auth/actions";
import { listCompaniesAction } from "@/modules/directory/actions";
import type { DirectoryCompany } from "@/modules/directory/company-types";
import { DirectoryClient } from "@/modules/directory/directory-client";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function DirectoryPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "directory.view");
  const companies = await listCompaniesAction();
  const rows: DirectoryCompany[] = companies.map((c) => ({
    id: c.id,
    name: c.name,
    company_type: c.company_type,
    email: c.email,
    phone: c.phone,
    city: c.city,
  }));

  return (
    <PageShell>
      <PageHeader
        title="Directory"
        description="Clients, contractors, and contacts. Select a company to fix a name or details. Delete lives in each row’s overflow menu."
        actions={
          <Can permission="directory.manage" role={session.role_name}>
            <Link
              href="/directory/deleted"
              className="text-sm underline-offset-2 hover:underline"
            >
              Recently deleted
            </Link>
          </Can>
        }
      />
      <DirectoryClient
        initialCompanies={rows}
        canCreate={hasPermission(session, "directory.create")}
        canEdit={hasPermission(session, "directory.edit")}
        canDelete={hasPermission(session, "directory.delete")}
      />
    </PageShell>
  );
}
