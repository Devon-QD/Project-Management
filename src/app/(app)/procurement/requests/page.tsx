import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { PageHeader } from "@/components/page-header";
import { formatMoney } from "@/lib/format";
import { requireSession } from "@/modules/auth/actions";
import { listPRsAction } from "@/modules/procurement/actions";
import { CreatePRForm } from "@/modules/procurement/create-pr-form";

export default async function PurchaseRequestsPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "procurement.view");
  const prs = await listPRsAction();

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title="Purchase requests"
        description="Request materials before converting to a PO."
      />
      {session.role_name !== "Viewer" ? <CreatePRForm /> : null}
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b">
            <th className="py-2 pr-3">Title</th>
            <th className="py-2 pr-3">Status</th>
            <th className="py-2 pr-3">Items</th>
            <th className="py-2 pr-3">Est. TT$</th>
          </tr>
        </thead>
        <tbody>
          {prs.length === 0 ? (
            <tr>
              <td colSpan={4} className="text-muted-foreground py-4">
                No purchase requests yet.
              </td>
            </tr>
          ) : (
            prs.map((pr) => (
              <tr key={pr.id} className="border-b">
                <td className="py-2 pr-3">{pr.title}</td>
                <td className="py-2 pr-3">{pr.status}</td>
                <td className="py-2 pr-3">{pr.items.length}</td>
                <td className="py-2 pr-3">
                  {formatMoney(
                    pr.items.reduce(
                      (s, i) => s + i.qty * i.est_unit_price_base,
                      0
                    )
                  )}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
