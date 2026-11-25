import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { PageHeader } from "@/components/page-header";
import { formatMoney } from "@/lib/format";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { requireSession } from "@/modules/auth/actions";
import { ensureProcurementDemoSeed } from "@/modules/procurement/store";
import { procurementKpis } from "@/modules/procurement/kpis";
import { projectBudgetTotals } from "@/modules/budget/store";
import { DEMO_PROJECT_ID } from "@/lib/demo/seed";

export default async function ProcurementDashboardPage() {
  ensureDemoSeed();
  ensureProcurementDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "procurement.view");
  const kpis = procurementKpis();
  const budget = projectBudgetTotals(DEMO_PROJECT_ID);
  const overBudget = budget.forecast > budget.revised;

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title="Procurement dashboard"
        description="Cost/supply KPIs and budget alerts."
      />
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Tile label="Open POs" value={String(kpis.openPoCount)} />
        <Tile label="Open value" value={formatMoney(kpis.openPoValue)} />
        <Tile label="Pending approvals" value={String(kpis.pendingApprovals)} />
        <Tile label="Late deliveries" value={String(kpis.lateDeliveries)} />
        <Tile label="On-time %" value={`${kpis.onTimePct}%`} />
        <Tile label="Spend" value={formatMoney(kpis.spendMonth)} />
      </div>

      {overBudget ? (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
          🟠 Budget alert: forecast {formatMoney(budget.forecast)} exceeds revised{" "}
          {formatMoney(budget.revised)} on demo project.
        </div>
      ) : (
        <div className="text-muted-foreground text-sm">
          Budget on track — forecast {formatMoney(budget.forecast)} vs revised{" "}
          {formatMoney(budget.revised)}.
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <section>
          <h2 className="mb-2 font-semibold">POs by status</h2>
          <ul className="space-y-1 text-sm">
            {kpis.byStatus.map((r) => (
              <li key={r.status} className="flex justify-between border-b py-1">
                <span>{r.status}</span>
                <span>{r.count}</span>
              </li>
            ))}
          </ul>
        </section>
        <section>
          <h2 className="mb-2 font-semibold">Spend by supplier</h2>
          <ul className="space-y-1 text-sm">
            {kpis.bySupplier.map((r) => (
              <li key={r.name} className="flex justify-between border-b py-1">
                <span>{r.name}</span>
                <span>{formatMoney(r.spend)}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border p-3">
      <div className="text-muted-foreground text-xs">{label}</div>
      <div className="font-heading text-lg font-bold">{value}</div>
    </div>
  );
}
