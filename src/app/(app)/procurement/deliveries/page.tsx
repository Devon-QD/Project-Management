import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { requireSession } from "@/modules/auth/actions";
import { listDeliveriesAction } from "@/modules/procurement/actions";
import { DeliveryActions } from "@/modules/procurement/delivery-actions";

export default async function DeliveriesPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "procurement.view");
  const deliveries = await listDeliveriesAction();

  return (
    <PageShell>
      <PageHeader
        title="Deliveries"
        description="Late deliveries mark linked tasks at-risk (dates unchanged) and notify the PM and assignee."
      />
      <DeliveryActions
        deliveries={deliveries}
        canEdit={session.role_name !== "Viewer"}
      />
    </PageShell>
  );
}
