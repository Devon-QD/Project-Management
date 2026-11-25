import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import Link from "next/link";

import { Can } from "@/components/can";
import { PageHeader } from "@/components/page-header";
import { requireSession } from "@/modules/auth/actions";
import { listCompaniesAction } from "@/modules/directory/actions";
import { CreateCompanyForm } from "@/modules/directory/create-company-form";

export default async function DirectoryPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "directory.view");
  const companies = await listCompaniesAction();

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title="Directory"
        description="Clients, contractors, and contacts — start with clients."
      />

      <Can permission="directory.create" role={session.role_name}>
        <CreateCompanyForm />
      </Can>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b">
              <th className="py-2 pr-3">Name</th>
              <th className="py-2 pr-3">Type</th>
              <th className="py-2 pr-3">City</th>
              <th className="py-2 pr-3">Email</th>
            </tr>
          </thead>
          <tbody>
            {companies.map((c) => (
              <tr key={c.id} className="border-b">
                <td className="py-2 pr-3">
                  <Link className="underline-offset-2 hover:underline" href={`/directory/${c.id}`}>
                    {c.name}
                  </Link>
                </td>
                <td className="py-2 pr-3 capitalize">{c.company_type}</td>
                <td className="py-2 pr-3">{c.city ?? "—"}</td>
                <td className="py-2 pr-3">{c.email ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
