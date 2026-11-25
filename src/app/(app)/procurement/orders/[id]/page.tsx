import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import Link from "next/link";
import { notFound } from "next/navigation";

import { PageHeader } from "@/components/page-header";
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
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title={po.number}
        description={`${po.supplier?.name ?? "Supplier"} · ${po.status}`}
        actions={
          <Link href="/procurement/orders" className="text-sm underline">
            All POs
          </Link>
        }
      />
      {alerts.length > 0 ? (
        <ul className="space-y-2">
          {alerts.map((a) => (
            <li
              key={a.id}
              className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm"
            >
              {a.message}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border p-3 text-sm">
          <div className="text-muted-foreground text-xs">Amount</div>
          <div className="font-heading text-xl font-bold">
            {po.currency} {po.total.toFixed(2)}
          </div>
          <div className="text-muted-foreground text-xs">
            = {formatMoney(po.total_base)} @ FX {po.fx_rate}
          </div>
        </div>
        <div className="rounded-lg border p-3 text-sm">
          <div className="text-muted-foreground text-xs">Expected delivery</div>
          <div>{po.expected_delivery ?? "—"}</div>
        </div>
        <div className="rounded-lg border p-3 text-sm">
          <div className="text-muted-foreground text-xs">Linked tasks</div>
          <div className="font-mono text-xs">{po.task_ids.join(", ") || "—"}</div>
        </div>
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
            className="h-80 w-full rounded-md border bg-white"
          />
        </section>
      ) : null}
    </div>
  );
}
