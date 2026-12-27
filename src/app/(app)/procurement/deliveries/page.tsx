import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { tzDateIso } from "@/lib/schedule/progress";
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
        description="What is on the way and what has arrived. A delivery that misses its date is marked late the next morning, and its linked tasks are flagged at risk."
        backHref="/procurement"
      />
      <DeliveryActions deliveries={deliveries} today={tzDateIso(new Date())} />
    </PageShell>
  );
}
