import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { notFound } from "next/navigation";

import { Can } from "@/components/can";
import { PageHeader } from "@/components/page-header";
import { requireSession } from "@/modules/auth/actions";
import { getCompanyAction } from "@/modules/directory/actions";
import { CreateContactForm } from "@/modules/directory/create-contact-form";

type Props = { params: Promise<{ id: string }> };

export default async function CompanyPage({ params }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "directory.view");
  const { id } = await params;
  const data = await getCompanyAction(id);
  if (!data) notFound();

  const { company, contacts } = data;

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title={company.name}
        description={`${company.company_type} · ${company.city ?? "Trinidad and Tobago"}`}
      />
      <dl className="grid max-w-lg gap-2 text-sm">
        <div className="flex justify-between gap-4">
          <dt className="text-muted-foreground">Email</dt>
          <dd>{company.email ?? "—"}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-muted-foreground">Phone</dt>
          <dd>{company.phone ?? "—"}</dd>
        </div>
      </dl>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Contacts</h2>
        <ul className="space-y-2 text-sm">
          {contacts.map((c) => (
            <li key={c.id} className="border-b py-2">
              <div className="font-medium">
                {c.full_name}
                {c.is_primary ? " · Primary" : ""}
              </div>
              <div className="text-muted-foreground">
                {[c.job_title, c.email, c.phone].filter(Boolean).join(" · ")}
              </div>
            </li>
          ))}
        </ul>
        <Can permission="directory.create" role={session.role_name}>
          <CreateContactForm companyId={company.id} />
        </Can>
      </section>
    </div>
  );
}
