import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { notFound } from "next/navigation";

import { Can } from "@/components/can";
import { PageHeader } from "@/components/page-header";
import { formatMoney } from "@/lib/format";
import { requireSession } from "@/modules/auth/actions";
import { getSupplierAction } from "@/modules/procurement/suppliers/actions";
import { RateSupplierForm } from "@/modules/procurement/suppliers/rate-supplier-form";
import { AddComplianceForm } from "@/modules/procurement/suppliers/add-compliance-form";

type Props = { params: Promise<{ id: string }> };

export default async function SupplierDetailPage({ params }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "directory.view");
  const { id } = await params;
  const data = await getSupplierAction(id);
  if (!data) notFound();
  const { company, scorecard, compliance } = data;

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title={company.name}
        description={`Supplier scorecard · ${company.city ?? "Trinidad and Tobago"}`}
      />
      <div className="grid gap-4 sm:grid-cols-4">
        <Stat label="Rating" value={scorecard.rating.toFixed(1)} />
        <Stat label="On-time" value={`${scorecard.on_time_pct}%`} />
        <Stat label="Spend" value={formatMoney(scorecard.spend_base, "TTD")} />
        <Stat label="Late deliveries" value={String(scorecard.late_deliveries)} />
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
                · {c.doc_type} · {c.status}
                {c.expiry_date ? ` · expires ${c.expiry_date}` : ""}
              </span>
            </li>
          ))}
        </ul>
        <Can permission="directory.edit" role={session.role_name}>
          <AddComplianceForm companyId={company.id} />
        </Can>
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border p-4">
      <div className="text-muted-foreground text-xs">{label}</div>
      <div className="font-heading text-2xl font-bold">{value}</div>
    </div>
  );
}
