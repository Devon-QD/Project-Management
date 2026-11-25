import { listDeliveries, listPOs, listApprovals } from "@/modules/procurement/store";
import { listSuppliers } from "@/modules/procurement/suppliers/store";

export function procurementKpis() {
  const orders = listPOs();
  const deliveries = listDeliveries();
  const pending = listApprovals("pending").length + listApprovals("escalated").length;
  const late = deliveries.filter((d) => d.status === "late").length;
  const openPos = orders.filter((p) =>
    ["approved", "sent", "partially_received", "pending_approval"].includes(p.status)
  );
  const spendMonth = orders
    .filter((p) => p.status !== "cancelled" && p.status !== "rejected")
    .reduce((s, p) => s + p.total_base, 0);
  const onTime =
    deliveries.length === 0
      ? 100
      : Math.round(
          ((deliveries.length - late) / deliveries.length) * 100
        );

  return {
    openPoCount: openPos.length,
    openPoValue: openPos.reduce((s, p) => s + p.total_base, 0),
    pendingApprovals: pending,
    lateDeliveries: late,
    onTimePct: onTime,
    spendMonth,
    bySupplier: listSuppliers().map((s) => ({
      name: s.name,
      spend: s.scorecard.spend_base,
      on_time_pct: s.scorecard.on_time_pct,
    })),
    byStatus: Object.entries(
      orders.reduce<Record<string, number>>((acc, p) => {
        acc[p.status] = (acc[p.status] ?? 0) + 1;
        return acc;
      }, {})
    ).map(([status, count]) => ({ status, count })),
  };
}
