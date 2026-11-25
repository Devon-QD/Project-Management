import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { PageHeader } from "@/components/page-header";
import { requireSession } from "@/modules/auth/actions";
import { listDeliveriesAction } from "@/modules/procurement/actions";
import { DeliveryActions } from "@/modules/procurement/delivery-actions";

export default async function DeliveriesPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "procurement.view");
  const deliveries = await listDeliveriesAction();

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title="Deliveries"
        description="Late deliveries flag linked tasks and alert PM + Procurement."
      />
      <DeliveryActions
        deliveries={deliveries}
        canEdit={session.role_name !== "Viewer"}
      />
    </div>
  );
}
