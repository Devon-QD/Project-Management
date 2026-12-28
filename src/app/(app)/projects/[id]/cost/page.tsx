import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireProjectOrNotFound } from "@/lib/live/resolve-project";

import { KpiTile } from "@/components/kpi-tile";
import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { formatIsoDate, formatMoney } from "@/lib/format";
import { hasPermission } from "@/lib/permissions/check";
import { formatDaysVariance } from "@/lib/evm/earned-schedule";
import { listIndicatorHistory } from "@/modules/budget/indicator-history";
import { IndicatorTrend } from "@/modules/budget/indicator-trend";
import { persistenceDb } from "@/lib/persistence/sync";
import { projectEvm } from "@/modules/budget/evm";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { requireSession } from "@/modules/auth/actions";
import { listCostEntries } from "@/modules/budget/cost-entries";
import { CostEntriesTable } from "@/modules/budget/cost-entries-table";
import { costEntryDeleteBlock } from "@/modules/budget/line-guards";
import { listCostCodes } from "@/modules/budget/store";
import { AddCostEntryForm } from "@/modules/budget/add-cost-entry-form";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = { params: Promise<{ id: string }> };

export default async function ProjectCostPage({ params }: Props) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "budget.view");
  const { id } = await params;
  await requireProjectOrNotFound(id);

  const evm = projectEvm(id);
  const history = await listIndicatorHistory(persistenceDb(), id);
  const entries = listCostEntries(id);
  const codes = listCostCodes().map((c) => ({
    id: c.id,
    code: c.code,
    name: c.name,
  }));
  // Without posted cost there is no CPI, and nothing to forecast from (as in the report).
  const costed = evm.ac > 0;
  const es = evm.earned;
  const canEdit = hasPermission(session, "budget.edit", { projectId: id });

  return (
    <PageShell>
      <PageHeader
        title="Cost & EVM"
        description="Posted cost entries are the only source of actual on the budget. Each entry needs a cost code. Earned value in TT$."
      />
      {evm.method === "cost_loaded" ? (
        <p className="text-muted-foreground text-xs" data-evm-method="cost_loaded">
          As of {formatIsoDate(evm.asOf)}: PV = BAC × {evm.plannedPct.toFixed(1)}%
          planned ({formatMoney(evm.plannedCost ?? 0)} of the{" "}
          {formatMoney(evm.baselineCost ?? 0)} schedule cost on baseline “
          {evm.baselineName}”, from resources and rates), EV = BAC ×{" "}
          {evm.earnedPct.toFixed(1)}% complete (each task weighted by its
          schedule cost), AC = posted cost entries.
        </p>
      ) : (
        <p className="text-muted-foreground text-xs" data-evm-method="duration">
          As of {formatIsoDate(evm.asOf)}: PV = BAC × {evm.plannedPct.toFixed(1)}%
          planned (
          {evm.baselineName
            ? `baseline “${evm.baselineName}”`
            : "current task dates; no baseline saved"}
          ), EV = BAC × {evm.earnedPct.toFixed(1)}% complete (duration-weighted),
          AC = posted cost entries. Give resources rates and save a baseline to
          plan value from schedule cost instead.
        </p>
      )}
      <div className="grid min-w-0 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiTile
          label="SPI"
          value={evm.pv > 0 ? evm.spi.toFixed(2) : "—"}
          comparison={evm.pv > 0 ? "Work done ÷ work planned" : "Nothing planned yet, or no budget"}
        />
        <KpiTile
          label="SPI(t)"
          value={es ? es.spiT.toFixed(2) : "—"}
          comparison={es ? "Earned time ÷ time passed" : "The plan has not started"}
        />
        <KpiTile
          label="CPI"
          value={costed ? evm.cpi.toFixed(2) : "—"}
          comparison={costed ? "Work done ÷ its cost" : "No cost posted yet"}
        />
        <KpiTile
          label="TCPI"
          value={evm.tcpi == null ? "—" : evm.tcpi.toFixed(2)}
          comparison={
            evm.tcpi != null
              ? "CPI needed from here to finish on budget"
              : evm.bac <= 0
                ? "No budget entered yet"
                : evm.ev >= evm.bac - 0.005
                  ? "No work left"
                  : "The budget is already spent"
          }
        />
      </div>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiTile label="SV" value={formatMoney(evm.sv)} comparison="Schedule variance: EV − PV" />
        <KpiTile
          label="CV"
          value={costed ? formatMoney(evm.cv) : "—"}
          comparison="Cost variance: EV − AC"
        />
        <KpiTile
          label="Earned schedule"
          value={es ? `${es.es.toFixed(1)} days` : "—"}
          comparison={
            es
              ? `${formatDaysVariance(es.svT)} · ${es.at.toFixed(1)} days passed of ${es.plannedDays} planned`
              : "The plan has not started"
          }
        />
        <KpiTile
          label="VAC"
          value={costed ? formatMoney(evm.vac) : "—"}
          comparison="Variance at completion: BAC − EAC"
        />
      </div>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiTile label="BAC" value={formatMoney(evm.bac)} />
        <KpiTile label="PV" value={formatMoney(evm.pv)} />
        <KpiTile label="EV" value={formatMoney(evm.ev)} />
        <KpiTile label="AC" value={formatMoney(evm.ac)} />
      </div>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <KpiTile
          label="EAC"
          value={costed ? formatMoney(evm.eac) : "—"}
          comparison="Estimate at completion: BAC ÷ CPI"
        />
        <KpiTile
          label="ETC"
          value={costed ? formatMoney(evm.etc) : "—"}
          comparison="Estimate to complete: EAC − AC"
        />
      </div>

      <section className="bg-card min-w-0 rounded-lg border p-4">
        <h2 className="mb-3 text-sm font-semibold">Trend</h2>
        <IndicatorTrend points={history} />
      </section>

      {canEdit ? <AddCostEntryForm projectId={id} codes={codes} /> : null}

      <CostEntriesTable
        projectId={id}
        entries={entries.map((e) => ({
          id: e.id,
          entry_date: e.entry_date,
          description: e.description,
          cost_code_id: e.cost_code_id,
          amount_base: e.amount_base,
          po_id: e.po_id,
          deleteBlock: costEntryDeleteBlock(e),
          updated_at: e.updated_at ?? null,
        }))}
        codes={codes}
        canEdit={canEdit}
      />
    </PageShell>
  );
}
