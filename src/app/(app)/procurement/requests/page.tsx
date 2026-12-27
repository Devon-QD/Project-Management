import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { hasPermission } from "@/lib/permissions/check";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireSession } from "@/modules/auth/actions";
import {
  listPRsAction,
  procurementMetaAction,
} from "@/modules/procurement/actions";
import type { PurchaseRequestRow } from "@/modules/procurement/list-types";
import { prDeleteBlockReason } from "@/modules/procurement/pr-guards";
import { prTotal } from "@/modules/procurement/store";
import { PurchaseRequestsClient } from "@/modules/procurement/purchase-requests-client";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function PurchaseRequestsPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "procurement.view");
  const [prs, meta] = await Promise.all([
    listPRsAction(),
    procurementMetaAction(),
  ]);
  const canCreate = hasPermission(session, "procurement.create");
  const canEdit =
    hasPermission(session, "procurement.edit") || canCreate;
  const canDelete =
    hasPermission(session, "procurement.delete") || canCreate;
  const rows: PurchaseRequestRow[] = prs.map((pr) => ({
    id: pr.id,
    title: pr.title,
    project_id: pr.project_id,
    status: pr.status,
    items: pr.items,
    canApprove: hasPermission(session, "procurement.approve", {
      projectId: pr.project_id,
      amount: prTotal(pr),
    }),
    deleteBlock: prDeleteBlockReason(pr.id),
    updated_at: pr.updated_at ?? null,
  }));

  return (
    <PageShell>
      <PageHeader
        title="Purchase requests"
        description="Ask for materials here. Once a request is approved it can become a purchase order."
      />
      <PurchaseRequestsClient
        initialPrs={rows}
        projects={meta.projects}
        codes={meta.codes.map((c) => ({
          id: c.id,
          code: c.code,
          name: c.name,
        }))}
        suppliers={meta.suppliers.map((s) => ({ id: s.id, name: s.name }))}
        defaultProjectId={meta.defaultProjectId}
        canCreate={canCreate}
        canEdit={canEdit}
        canDelete={canDelete}
      />
    </PageShell>
  );
}
