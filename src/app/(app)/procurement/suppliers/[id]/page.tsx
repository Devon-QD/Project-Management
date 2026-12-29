import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { notFound } from "next/navigation";

import { Can } from "@/components/can";
import { KpiTile } from "@/components/kpi-tile";
import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { formatIsoDate, formatMoney } from "@/lib/format";
import { hasPermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { DirectoryEntryMenu } from "@/modules/directory/directory-entry-menu";
import { getSupplierAction } from "@/modules/procurement/suppliers/actions";
import { RateSupplierForm } from "@/modules/procurement/suppliers/rate-supplier-form";
import { AddComplianceForm } from "@/modules/procurement/suppliers/add-compliance-form";
import { statusLabel } from "@/lib/status-label";

type Props = { params: Promise<{ id: string }> };

export default async function SupplierDetailPage({ params }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "directory.view");
  const { id } = await params;
  const data = await getSupplierAction(id);
  if (!data) notFound();
  const { company, scorecard, compliance } = data;

  return (
    <PageShell>
      <PageHeader
        title={company.name}
        description={`Supplier scorecard · ${company.city ?? "Trinidad and Tobago"}`}
        backHref="/procurement/suppliers"
        actions={
          <DirectoryEntryMenu
            kind="company"
            id={company.id}
            name={company.name}
            canDelete={hasPermission(session, "directory.delete")}
            redirectTo="/procurement/suppliers"
          />
        }
      />
      <div className="grid min-w-0 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiTile label="Rating" value={scorecard.rating > 0 ? `${scorecard.rating.toFixed(1)} / 5` : "Not rated"} />
        <KpiTile label="Delivered on time" value={scorecard.on_time_pct == null ? "—" : `${scorecard.on_time_pct}%`} />
        <KpiTile
          label="Ordered to date"
          value={formatMoney(scorecard.spend_base, "TTD")}
        />
        <KpiTile
          label="Late deliveries"
          value={String(scorecard.late_deliveries)}
        />
      </div>

      <Can permission="directory.edit" role={session.role_name}>
        <RateSupplierForm companyId={company.id} rating={scorecard.rating} />
      </Can>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Compliance</h2>
        <ul className="space-y-2 text-sm">
          {compliance.map((c) => (
            <li key={c.id} className="border-b py-2">
              <span className="font-medium">{c.title}</span>
              <span className="text-muted-foreground">
                {" "}
                · {c.doc_type} · {statusLabel(c.status)}
                {c.expiry_date ? ` · expires ${formatIsoDate(c.expiry_date)}` : ""}
              </span>
            </li>
          ))}
        </ul>
        <Can permission="directory.edit" role={session.role_name}>
          <AddComplianceForm companyId={company.id} />
        </Can>
      </section>
    </PageShell>
  );
}
