import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { hasPermission } from "@/lib/permissions/check";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireSession } from "@/modules/auth/actions";
import {
  listPOsAction,
  procurementMetaAction,
} from "@/modules/procurement/actions";
import type { PurchaseOrderRow } from "@/modules/procurement/list-types";
import {
  poDeleteBlockReason,
  poUpdateBlockReason,
} from "@/modules/procurement/po-guards";
import { isOpenPurchaseOrder } from "@/modules/projects/complete";
import { getProject } from "@/modules/projects/store";
import { PurchaseOrdersClient } from "@/modules/procurement/purchase-orders-client";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function PurchaseOrdersPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "procurement.view");
  const [orders, meta] = await Promise.all([
    listPOsAction(),
    procurementMetaAction(),
  ]);
  const canCreate = hasPermission(session, "procurement.create");
  const canEdit =
    hasPermission(session, "procurement.edit") || canCreate;
  const canDelete =
    hasPermission(session, "procurement.delete") || canCreate;
  const rows: PurchaseOrderRow[] = orders.map((po) => ({
    id: po.id,
    number: po.number,
    project_id: po.project_id,
    supplier_id: po.supplier_id,
    supplier_name: po.supplier?.name ?? po.supplier_name ?? "—",
    status: po.status,
    currency: po.currency,
    fx_rate: po.fx_rate,
    total: po.total,
    total_base: po.total_base,
    expected_delivery: po.expected_delivery,
    task_ids: po.task_ids,
    pr_id: po.pr_id,
    lines: po.lines,
    deleteBlock: poDeleteBlockReason(po.id),
    updateBlock: poUpdateBlockReason(po.id),
    closeOut:
      getProject(po.project_id)?.status === "completed" &&
      isOpenPurchaseOrder(po),
    updated_at: po.updated_at ?? null,
  }));

  return (
    <PageShell>
      <PageHeader
        title="Purchase orders"
        description="Approved, sent, and received PO lines are the only source of committed on the budget. Select a row to edit. Committed POs cannot be deleted."
      />
      <PurchaseOrdersClient
        initialOrders={rows}
        suppliers={meta.suppliers.map((s) => ({ id: s.id, name: s.name }))}
        codes={meta.codes.map((c) => ({
          id: c.id,
          code: c.code,
          name: c.name,
        }))}
        tasks={meta.tasks}
        projects={meta.projects}
        defaultProjectId={meta.defaultProjectId}
        canCreate={canCreate}
        canEdit={canEdit}
        canDelete={canDelete}
      />
    </PageShell>
  );
}
