import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { notFound } from "next/navigation";

import { KpiTile } from "@/components/kpi-tile";
import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { RecordPresence } from "@/components/live/presence";
import { formatMoney } from "@/lib/format";
import { requireSession } from "@/modules/auth/actions";
import { listAlertsFor } from "@/modules/announcements/store";
import { getPOPdfAction, listPOsAction } from "@/modules/procurement/actions";
import { POActions } from "@/modules/procurement/po-actions";

type Props = { params: Promise<{ id: string }> };

export default async function PODetailPage({ params }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "procurement.view");
  const { id } = await params;
  const orders = await listPOsAction();
  const po = orders.find((p) => p.id === id);
  if (!po) notFound();
  const pdf = await getPOPdfAction(id);
  const alerts = listAlertsFor("purchase_order", id);

  return (
    <PageShell>
      <PageHeader
        title={po.number}
        description={`${po.supplier?.name ?? po.supplier_name ?? "Supplier"} · ${po.status}`}
        backHref="/procurement/orders"
      />
      <RecordPresence entityType="purchase_order" entityId={id} />
      {alerts.length > 0 ? (
        <ul className="space-y-2">
          {alerts.map((a) => (
            <li
              key={a.id}
              className="rounded-none border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm"
            >
              {a.message}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="grid min-w-0 gap-3 sm:grid-cols-3">
        <KpiTile
          label="Amount"
          value={`${po.currency} ${po.total.toFixed(2)}`}
          comparison={`= ${formatMoney(po.total_base)} @ FX ${po.fx_rate}`}
        />
        <KpiTile
          label="Expected delivery"
          value={po.expected_delivery ?? "—"}
        />
        <KpiTile
          label="Linked tasks"
          value={po.task_ids.length ? String(po.task_ids.length) : "—"}
          comparison={po.task_ids.join(", ") || undefined}
        />
      </div>

      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b">
            <th className="py-2">Description</th>
            <th className="py-2">Qty</th>
            <th className="py-2">Price</th>
            <th className="py-2">TT$</th>
          </tr>
        </thead>
        <tbody>
          {po.lines.map((l) => (
            <tr key={l.id} className="border-b">
              <td className="py-2">{l.description}</td>
              <td className="py-2">{l.qty}</td>
              <td className="py-2">{l.unit_price}</td>
              <td className="py-2">{formatMoney(l.amount_base)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <POActions poId={po.id} status={po.status} role={session.role_name} />

      {pdf ? (
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">PO PDF preview</h2>
          <iframe
            title={pdf.number}
            srcDoc={pdf.html}
            className="h-80 w-full rounded-none border bg-white"
          />
        </section>
      ) : null}
    </PageShell>
  );
}
