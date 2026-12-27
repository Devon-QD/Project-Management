import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import {
  filterVisibleProjects,
  visibleProjectIdSet,
} from "@/lib/permissions/project-acl";
import { KpiTile } from "@/components/kpi-tile";
import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { formatMoney } from "@/lib/format";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { requireSession } from "@/modules/auth/actions";
import { ensureProcurementDemoSeed } from "@/modules/procurement/store";
import { procurementKpis } from "@/modules/procurement/kpis";
import { projectLedger } from "@/modules/budget/ledger";
import { listProjects } from "@/modules/projects/store";
import { statusLabel } from "@/lib/status-label";

export default async function ProcurementDashboardPage() {
  ensureDemoSeed();
  ensureProcurementDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "procurement.view");
  const kpis = procurementKpis(visibleProjectIdSet(session));
  const orgProjects = filterVisibleProjects(
    session,
    listProjects().filter((p) => p.org_id === session.org_id)
  );
  const budgetAlerts = orgProjects
    .map((p) => {
      const totals = projectLedger(p.id).totals;
      return totals.forecast > totals.revised ? { project: p, totals } : null;
    })
    .filter((x): x is NonNullable<typeof x> => x != null);

  const rollup = orgProjects.reduce(
    (acc, p) => {
      const t = projectLedger(p.id).totals;
      return {
        forecast: acc.forecast + t.forecast,
        revised: acc.revised + t.revised,
      };
    },
    { forecast: 0, revised: 0 }
  );
  const overBudget = budgetAlerts.length > 0;

  return (
    <PageShell>
      <PageHeader
        title="Procurement dashboard"
        description="Open orders, late deliveries and projects over budget."
        backHref="/procurement"
      />
      <div
        data-testid="procurement-dashboard-kpis"
        className="grid min-w-0 grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6"
      >
        <KpiTile label="Open POs" value={String(kpis.openPoCount)} />
        <KpiTile label="Open value" value={formatMoney(kpis.openPoValue)} />
        <KpiTile
          label="Pending approvals"
          value={String(kpis.pendingApprovals)}
        />
        <KpiTile label="Late deliveries" value={String(kpis.lateDeliveries)} />
        <KpiTile
          label="Delivered on time"
          value={kpis.onTimePct == null ? "—" : `${kpis.onTimePct}%`}
        />
        <KpiTile label="Ordered to date" value={formatMoney(kpis.ordered)} />
      </div>

      {overBudget ? (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
          Over budget on {budgetAlerts.length} project
          {budgetAlerts.length === 1 ? "" : "s"}:
          <ul className="mt-2 list-inside list-disc">
            {budgetAlerts.map(({ project, totals }) => (
              <li key={project.id}>
                {project.name}: forecast {formatMoney(totals.forecast)} exceeds
                revised {formatMoney(totals.revised)}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="text-muted-foreground text-sm">
          No project is forecast over budget. Forecast {formatMoney(rollup.forecast)}{" "}
          vs revised {formatMoney(rollup.revised)}.
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <section>
          <h2 className="mb-2 font-semibold">POs by status</h2>
          <ul className="space-y-1 text-sm">
            {kpis.byStatus.map((r) => (
              <li key={r.status} className="flex justify-between border-b py-1">
                <span>{statusLabel(r.status)}</span>
                <span>{r.count}</span>
              </li>
            ))}
          </ul>
        </section>
        <section>
          <h2 className="mb-2 font-semibold">Ordered by supplier</h2>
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
    </PageShell>
  );
}
