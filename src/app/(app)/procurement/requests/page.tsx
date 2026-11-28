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
    deleteBlock: prDeleteBlockReason(pr.id),
    updated_at: pr.updated_at ?? null,
  }));

  return (
    <PageShell>
      <PageHeader
        title="Purchase requests"
        description="Request materials before converting to a PO. Select a row to edit. Delete lives in each row’s overflow menu; attached requests stay blocked."
      />
      <PurchaseRequestsClient
        initialPrs={rows}
        projects={meta.projects}
        codes={meta.codes.map((c) => ({
          id: c.id,
          code: c.code,
          name: c.name,
        }))}
        defaultProjectId={meta.defaultProjectId}
        canCreate={canCreate}
        canEdit={canEdit}
        canDelete={canDelete}
      />
    </PageShell>
  );
}
