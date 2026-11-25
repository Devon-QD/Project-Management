import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { notFound } from "next/navigation";

import { PageHeader } from "@/components/page-header";
import { formatMoney } from "@/lib/format";
import { requireSession } from "@/modules/auth/actions";
import { getProjectBudgetAction } from "@/modules/budget/actions";
import { getProject } from "@/modules/projects/store";
import { ensureDemoSeed } from "@/lib/demo/seed";

type Props = { params: Promise<{ id: string }> };

export default async function ProjectBudgetPage({ params }: Props) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "budget.view");
  const { id } = await params;
  if (!getProject(id)) notFound();
  const data = await getProjectBudgetAction(id);

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title="Budget"
        description="Amounts in TT$ (base currency)."
      />
      <div className="grid gap-3 sm:grid-cols-5">
        {(
          [
            ["Original", data.totals.original],
            ["Revised", data.totals.revised],
            ["Committed", data.totals.committed],
            ["Actual", data.totals.actual],
            ["Forecast", data.totals.forecast],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="rounded-lg border p-3">
            <div className="text-muted-foreground text-xs">{label}</div>
            <div className="font-heading text-lg font-bold">
              {formatMoney(value, "TTD")}
            </div>
          </div>
        ))}
      </div>
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b">
            <th className="py-2 pr-3">Code</th>
            <th className="py-2 pr-3">Revised</th>
            <th className="py-2 pr-3">Committed</th>
            <th className="py-2 pr-3">Actual</th>
            <th className="py-2 pr-3">Forecast</th>
            <th className="py-2 pr-3">Available</th>
          </tr>
        </thead>
        <tbody>
          {data.lines.map((l) => (
            <tr key={l.id} className="border-b">
              <td className="py-2 pr-3">
                <span className="font-mono text-xs">{l.cost_code.code}</span>{" "}
                {l.cost_code.name}
              </td>
              <td className="py-2 pr-3">{formatMoney(l.revised_amount_base)}</td>
              <td className="py-2 pr-3">{formatMoney(l.committed_base)}</td>
              <td className="py-2 pr-3">{formatMoney(l.actual_base)}</td>
              <td className="py-2 pr-3">{formatMoney(l.forecast_base)}</td>
              <td className="py-2 pr-3">{formatMoney(l.available_base)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
