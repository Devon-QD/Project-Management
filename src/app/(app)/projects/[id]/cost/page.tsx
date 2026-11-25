import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { notFound } from "next/navigation";

import { PageHeader } from "@/components/page-header";
import { formatMoney } from "@/lib/format";
import { computeEvm, estimateEv, estimatePv } from "@/lib/evm";
import { projectKpis } from "@/lib/dashboard/kpis";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { requireSession } from "@/modules/auth/actions";
import { projectBudgetTotals } from "@/modules/budget/store";
import { listCostEntries } from "@/modules/budget/cost-entries";
import { getProject } from "@/modules/projects/store";
import { listTasks } from "@/modules/tasks/store";
import { AddCostEntryForm } from "@/modules/budget/add-cost-entry-form";

type Props = { params: Promise<{ id: string }> };

export default async function ProjectCostPage({ params }: Props) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "budget.view");
  const { id } = await params;
  if (!getProject(id)) notFound();

  const totals = projectBudgetTotals(id);
  const tasks = listTasks(id);
  const kpis = projectKpis(tasks);
  const evm = computeEvm({
    bac: totals.revised,
    pv: estimatePv(totals.revised, 0.35),
    ev: estimateEv(totals.revised, kpis.pctComplete),
    ac: totals.actual,
  });
  const entries = listCostEntries(id);

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title="Cost & EVM"
        description="Cost entries, forecast and earned value (TT$)."
      />
      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="CPI" value={evm.cpi.toFixed(2)} />
        <Stat label="SPI" value={evm.spi.toFixed(2)} />
        <Stat label="EAC" value={formatMoney(evm.eac)} />
        <Stat label="VAC" value={formatMoney(evm.vac)} />
      </div>
      <div className="grid gap-3 sm:grid-cols-4 text-sm">
        <Stat label="BAC" value={formatMoney(evm.bac)} />
        <Stat label="PV" value={formatMoney(evm.pv)} />
        <Stat label="EV" value={formatMoney(evm.ev)} />
        <Stat label="AC" value={formatMoney(evm.ac)} />
      </div>

      {session.role_name !== "Viewer" ? (
        <AddCostEntryForm projectId={id} />
      ) : null}

      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b">
            <th className="py-2">Date</th>
            <th className="py-2">Description</th>
            <th className="py-2">Amount</th>
          </tr>
        </thead>
        <tbody>
          {entries.length === 0 ? (
            <tr>
              <td colSpan={3} className="text-muted-foreground py-4">
                No cost entries yet.
              </td>
            </tr>
          ) : (
            entries.map((e) => (
              <tr key={e.id} className="border-b">
                <td className="py-2">{e.entry_date}</td>
                <td className="py-2">{e.description}</td>
                <td className="py-2">{formatMoney(e.amount_base)}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border p-3">
      <div className="text-muted-foreground text-xs">{label}</div>
      <div className="font-heading text-xl font-bold">{value}</div>
    </div>
  );
}
