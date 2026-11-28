import { notFound } from "next/navigation";

import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { hasPermission } from "@/lib/permissions/check";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireSession } from "@/modules/auth/actions";
import { getCompanyAction } from "@/modules/directory/actions";
import { CompanyDetailClient } from "@/modules/directory/company-detail-client";
import type {
  DirectoryCompany,
  DirectoryContact,
} from "@/modules/directory/company-types";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type Props = { params: Promise<{ id: string }> };

export default async function CompanyPage({ params }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "directory.view");
  const { id } = await params;
  const data = await getCompanyAction(id);
  if (!data) notFound();

  const company: DirectoryCompany = {
    id: data.company.id,
    name: data.company.name,
    company_type: data.company.company_type,
    email: data.company.email,
    phone: data.company.phone,
    city: data.company.city,
  };
  const contacts: DirectoryContact[] = data.contacts.map((c) => ({
    id: c.id,
    company_id: c.company_id,
    full_name: c.full_name,
    email: c.email,
    phone: c.phone,
    job_title: c.job_title,
    is_primary: c.is_primary,
  }));

  return (
    <PageShell>
      <PageHeader
        title={company.name}
        description={`${company.company_type} · ${company.city ?? "Trinidad and Tobago"}`}
        backHref="/directory"
        crumbs={[
          { label: "Directory", href: "/directory" },
          { label: company.name },
        ]}
      />
      <CompanyDetailClient
        company={company}
        contacts={contacts}
        canCreate={hasPermission(session, "directory.create")}
        canEdit={hasPermission(session, "directory.edit")}
        canDelete={hasPermission(session, "directory.delete")}
      />
    </PageShell>
  );
}
