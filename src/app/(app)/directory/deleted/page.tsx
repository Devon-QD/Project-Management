import { requirePermissionOrRedirect } from "@/lib/permissions/guard";

import {
  dataTableCompactClass,
  dataTableEmptyClass,
  dataTableHeadClass,
  dataTableRowClass,
  dataTableTdClass,
  dataTableThClass,
} from "@/components/data-table-styles";
import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { densePadClass, floatSurfaceClass } from "@/components/ui/card";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { requireSession } from "@/modules/auth/actions";
import { listDeletedDirectoryAction } from "@/modules/directory/actions";
import { RestoreDirectoryEntryButton } from "@/modules/directory/delete-entry-button";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function DeletedDirectoryPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "directory.manage");
  const { companies, contacts } = await listDeletedDirectoryAction();

  return (
    <PageShell>
      <PageHeader
        title="Recently deleted"
        description="Deleted directory entries. Restoring puts them back in lists, pickers and search."
        backHref="/directory"
        crumbs={[
          { label: "Directory", href: "/directory" },
          { label: "Recently deleted" },
        ]}
      />

      <section className={cn(floatSurfaceClass, densePadClass, "overflow-x-auto")}>
        <h2 className="font-heading text-foreground mb-3 text-base font-semibold">
          Companies
        </h2>
        {companies.length === 0 ? (
          <p className={dataTableEmptyClass}>No deleted companies.</p>
        ) : (
          <table className={dataTableCompactClass} data-testid="deleted-companies">
            <thead className={dataTableHeadClass}>
              <tr>
                <th className={dataTableThClass}>Name</th>
                <th className={dataTableThClass}>Type</th>
                <th className={dataTableThClass}>Deleted</th>
                <th className={dataTableThClass}>By</th>
                <th className={dataTableThClass}>Still referenced by</th>
                <th className={dataTableThClass}>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {companies.map((c) => (
                <tr key={c.id} className={dataTableRowClass}>
                  <td className={`${dataTableTdClass} font-medium`}>{c.name}</td>
                  <td className={`${dataTableTdClass} capitalize`}>{c.company_type}</td>
                  <td className={dataTableTdClass}>
                    {formatDate(c.deleted_at, { withTime: true })}
                  </td>
                  <td className={dataTableTdClass}>{c.deleted_by_name ?? "—"}</td>
                  <td className={`${dataTableTdClass} text-muted-foreground`}>
                    {c.references.length
                      ? c.references
                          .map((r) => `${r.count} ${r.count === 1 ? r.singular : r.plural}`)
                          .join(", ")
                      : "—"}
                  </td>
                  <td className={`${dataTableTdClass} text-right`}>
                    <RestoreDirectoryEntryButton kind="company" id={c.id} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className={cn(floatSurfaceClass, densePadClass, "overflow-x-auto")}>
        <h2 className="font-heading text-foreground mb-3 text-base font-semibold">
          Contacts
        </h2>
        {contacts.length === 0 ? (
          <p className={dataTableEmptyClass}>No deleted contacts.</p>
        ) : (
          <table className={dataTableCompactClass} data-testid="deleted-contacts">
            <thead className={dataTableHeadClass}>
              <tr>
                <th className={dataTableThClass}>Name</th>
                <th className={dataTableThClass}>Company</th>
                <th className={dataTableThClass}>Deleted</th>
                <th className={dataTableThClass}>By</th>
                <th className={dataTableThClass}>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {contacts.map((c) => (
                <tr key={c.id} className={dataTableRowClass}>
                  <td className={`${dataTableTdClass} font-medium`}>{c.full_name}</td>
                  <td className={dataTableTdClass}>
                    {c.company_name ?? "—"}
                    {c.company_deleted ? (
                      <span className="text-muted-foreground"> (deleted)</span>
                    ) : null}
                  </td>
                  <td className={dataTableTdClass}>
                    {formatDate(c.deleted_at, { withTime: true })}
                  </td>
                  <td className={dataTableTdClass}>{c.deleted_by_name ?? "—"}</td>
                  <td className={`${dataTableTdClass} text-right`}>
                    <RestoreDirectoryEntryButton kind="contact" id={c.id} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </PageShell>
  );
}
