import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { hasPermission } from "@/lib/permissions/check";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireSession } from "@/modules/auth/actions";
import type { SupplierListRow } from "@/modules/procurement/list-types";
import { listSuppliersAction } from "@/modules/procurement/suppliers/actions";
import { SuppliersClient } from "@/modules/procurement/suppliers/suppliers-client";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function SuppliersPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "directory.view");
  const suppliers = await listSuppliersAction();
  const rows: SupplierListRow[] = suppliers.map((s) => ({
    id: s.id,
    name: s.name,
    email: s.email,
    phone: s.phone,
    city: s.city,
    rating: s.scorecard.rating,
    on_time_pct: s.scorecard.on_time_pct,
    spend_base: s.scorecard.spend_base,
    open_pos: s.scorecard.open_pos,
    late_deliveries: s.scorecard.late_deliveries,
  }));

  return (
    <PageShell>
      <PageHeader
        title="Suppliers"
        description="Scorecards: on-time %, spend (TT$), rating. Select a supplier to fix a name or details. Delete lives in each row’s overflow menu."
      />
      <SuppliersClient
        initialSuppliers={rows}
        canCreate={hasPermission(session, "directory.create")}
        canEdit={hasPermission(session, "directory.edit")}
        canDelete={hasPermission(session, "directory.delete")}
      />
    </PageShell>
  );
}
