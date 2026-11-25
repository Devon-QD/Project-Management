import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import Link from "next/link";

import { PageHeader } from "@/components/page-header";
import { formatMoney } from "@/lib/format";
import { requireSession } from "@/modules/auth/actions";
import {
  listPOsAction,
  procurementMetaAction,
} from "@/modules/procurement/actions";
import { CreatePOForm } from "@/modules/procurement/create-po-form";

export default async function PurchaseOrdersPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "procurement.view");
  const [orders, meta] = await Promise.all([
    listPOsAction(),
    procurementMetaAction(),
  ]);

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title="Purchase orders"
        description="Multi-currency POs with locked FX and linked tasks."
      />
      {session.role_name !== "Viewer" ? (
        <CreatePOForm
          suppliers={meta.suppliers}
          codes={meta.codes}
          tasks={meta.tasks}
        />
      ) : null}
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b">
            <th className="py-2 pr-3">PO</th>
            <th className="py-2 pr-3">Supplier</th>
            <th className="py-2 pr-3">Status</th>
            <th className="py-2 pr-3">Currency</th>
            <th className="py-2 pr-3">TT$</th>
          </tr>
        </thead>
        <tbody>
          {orders.map((po) => (
            <tr key={po.id} className="border-b">
              <td className="py-2 pr-3">
                <Link
                  href={`/procurement/orders/${po.id}`}
                  className="font-mono text-xs hover:underline"
                >
                  {po.number}
                </Link>
              </td>
              <td className="py-2 pr-3">{po.supplier?.name ?? "—"}</td>
              <td className="py-2 pr-3">{po.status}</td>
              <td className="py-2 pr-3">
                {po.currency} {po.total.toFixed(2)} @ {po.fx_rate}
              </td>
              <td className="py-2 pr-3">{formatMoney(po.total_base)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
