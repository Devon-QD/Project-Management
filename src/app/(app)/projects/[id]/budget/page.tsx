import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireProjectOrNotFound } from "@/lib/live/resolve-project";

import { KpiTile } from "@/components/kpi-tile";
import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { ProgressFill } from "@/components/progress-fill";
import { formatMoney } from "@/lib/format";
import { hasPermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { getProjectBudgetAction } from "@/modules/budget/actions";
import { CashFlowChart } from "@/modules/budget/cash-flow-chart";
import { projectCashFlow } from "@/modules/budget/cash-flow";
import { BudgetLinesTable } from "@/modules/budget/budget-lines-table";
import { budgetLineDeleteBlock } from "@/modules/budget/line-guards";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { ensureContractLibrary } from "@/modules/contracts/library";
import { contractExposure } from "@/modules/contracts/exposure";
import { ContractExposurePanel } from "@/modules/contracts/exposure-panel";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = { params: Promise<{ id: string }> };

export default async function ProjectBudgetPage({ params }: Props) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "budget.view");
  const { id } = await params;
  await requireProjectOrNotFound(id);
  const data = await getProjectBudgetAction(id);
  const canEdit = hasPermission(session, "budget.edit", { projectId: id });
  ensureContractLibrary();
  const exposure = contractExposure(id);
  const cashFlow = projectCashFlow(id);
  const spendVsRevised =
    data.totals.revised > 0
      ? (data.totals.actual / data.totals.revised) * 100
      : 0;
  const forecastVsRevised =
    data.totals.revised > 0
      ? (data.totals.forecast / data.totals.revised) * 100
      : 0;

  return (
    <PageShell width="wide">
      <PageHeader
        title="Budget"
        description="Original and forecast live on each budget line. Revised comes from approved change orders on Control. Committed comes from approved, sent, or received purchase-order lines; actual from posted cost entries. Amounts in TT$ (base currency)."
      />
      <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <KpiTile
          label="Original"
          value={formatMoney(data.totals.original, "TTD")}
        />
        <KpiTile
          label="Revised"
          value={formatMoney(data.totals.revised, "TTD")}
        />
        <KpiTile
          label="Committed"
          value={formatMoney(data.totals.committed, "TTD")}
        />
        <KpiTile
          label="Actual"
          value={formatMoney(data.totals.actual, "TTD")}
          comparison={
            <ProgressFill
              value={spendVsRevised}
              tone={
                data.totals.actual > data.totals.revised ? "danger" : "default"
              }
              layout="inline"
              label="Actual vs revised"
            />
          }
        />
        <KpiTile
          label="Forecast"
          value={formatMoney(data.totals.forecast, "TTD")}
          comparison={
            <ProgressFill
              value={forecastVsRevised}
              tone={
                data.totals.forecast > data.totals.revised
                  ? "danger"
                  : "default"
              }
              layout="inline"
              label="Forecast vs revised"
            />
          }
        />
      </div>
      <ContractExposurePanel exposure={exposure} />
      {cashFlow.length ? (
        <section className="space-y-2 rounded-none border p-4">
          <h2 className="text-sm font-semibold">Cash-flow</h2>
          <p className="text-muted-foreground text-xs">
            Planned from revised budget spread across project months. Committed
            from approved PO expected-delivery (or approval) dates. Actual from
            cost entries.
          </p>
          {(() => {
            const last = cashFlow[cashFlow.length - 1]!;
            const pct =
              last.planned > 0 ? (last.actual / last.planned) * 100 : 0;
            return (
              <ProgressFill
                value={pct}
                layout="inline"
                label={`Actual vs planned ${formatMoney(last.actual)} / ${formatMoney(last.planned)}`}
              />
            );
          })()}
          <CashFlowChart points={cashFlow} />
        </section>
      ) : null}
      {data.warnings.length ? (
        <ul
          aria-label="Budget warnings"
          className="border-destructive/40 bg-destructive/10 space-y-1 border p-3 text-sm"
        >
          {data.warnings.map((w, i) => (
            <li
              key={i}
              className={
                w.severity === "info"
                  ? "text-muted-foreground"
                  : "text-destructive"
              }
            >
              <span className="font-semibold">
                {w.severity === "info" ? "Note: " : "Warning: "}
              </span>
              {w.message}
            </li>
          ))}
        </ul>
      ) : null}
      <p className="text-muted-foreground text-xs">
        Edit original and forecast on the line, then Save. Revised stays on
        Control change orders, committed on approved/sent/received POs, and
        actual on the Cost page so they cannot drift.
      </p>
      <BudgetLinesTable
        projectId={id}
        lines={data.lines.map((line) => ({
          ...line,
          deleteBlock: line.unbudgeted
            ? "This row has no budget line."
            : budgetLineDeleteBlock(id, line.cost_code_id),
        }))}
        canEdit={canEdit}
      />
    </PageShell>
  );
}
