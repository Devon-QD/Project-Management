import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { requireSession } from "@/modules/auth/actions";
import { listCostCodesAction } from "@/modules/budget/actions";
import { canManageCostCodes } from "@/modules/budget/can-manage-cost-codes";
import { CreateCostCodeForm } from "@/modules/budget/create-cost-code-form";

export default async function CostCodesPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "budget.view", "/settings");
  const codes = await listCostCodesAction();

  return (
    <PageShell>
      <PageHeader
        title="Cost codes"
        description="Organisation cost code catalogue for budgets and POs."
      />
      {canManageCostCodes(session) ? <CreateCostCodeForm /> : null}
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b">
            <th className="py-2 pr-3">Code</th>
            <th className="py-2 pr-3">Name</th>
            <th className="py-2 pr-3">Category</th>
          </tr>
        </thead>
        <tbody>
          {codes.map((c) => (
            <tr key={c.id} className="border-b">
              <td className="py-2 pr-3 font-mono text-xs">{c.code}</td>
              <td className="py-2 pr-3">{c.name}</td>
              <td className="py-2 pr-3 capitalize">{c.category}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </PageShell>
  );
}
