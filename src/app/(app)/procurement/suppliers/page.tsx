import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import Link from "next/link";

import { Can } from "@/components/can";
import { PageHeader } from "@/components/page-header";
import { formatMoney } from "@/lib/format";
import { requireSession } from "@/modules/auth/actions";
import { listSuppliersAction } from "@/modules/procurement/suppliers/actions";
import { CreateSupplierForm } from "@/modules/procurement/suppliers/create-supplier-form";

export default async function SuppliersPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "directory.view");
  const suppliers = await listSuppliersAction();

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title="Suppliers"
        description="Scorecards: on-time %, spend (TT$), rating."
      />
      <Can permission="directory.create" role={session.role_name}>
        <CreateSupplierForm />
      </Can>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b">
              <th className="py-2 pr-3">Supplier</th>
              <th className="py-2 pr-3">Rating</th>
              <th className="py-2 pr-3">On-time %</th>
              <th className="py-2 pr-3">Spend (TT$)</th>
              <th className="py-2 pr-3">Open POs</th>
              <th className="py-2 pr-3">Late</th>
            </tr>
          </thead>
          <tbody>
            {suppliers.map((s) => (
              <tr key={s.id} className="border-b">
                <td className="py-2 pr-3">
                  <Link
                    href={`/procurement/suppliers/${s.id}`}
                    className="hover:underline"
                  >
                    {s.name}
                  </Link>
                  <div className="text-muted-foreground text-xs">{s.city}</div>
                </td>
                <td className="py-2 pr-3">{s.scorecard.rating.toFixed(1)}</td>
                <td className="py-2 pr-3">{s.scorecard.on_time_pct}%</td>
                <td className="py-2 pr-3">
                  {formatMoney(s.scorecard.spend_base, "TTD")}
                </td>
                <td className="py-2 pr-3">{s.scorecard.open_pos}</td>
                <td className="py-2 pr-3">{s.scorecard.late_deliveries}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
