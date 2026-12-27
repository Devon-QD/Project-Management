import { listCostEntries, type CostEntry } from "@/modules/budget/cost-entries";
import { COMMITTED_PO_STATUSES } from "@/modules/budget/ledger";
import { getBudgetLine, type BudgetLine } from "@/modules/budget/store";
import { listChangeOrders } from "@/modules/field-control/store";
import { getPO, listPOs } from "@/modules/procurement/store";

const COMMITTED = new Set<string>(COMMITTED_PO_STATUSES);

export function budgetLineDeleteBlock(
  projectId: string,
  costCodeId: string,
  line?: BudgetLine | null
): string | null {
  const pos = listPOs({ project_id: projectId }).filter(
    (p) =>
      COMMITTED.has(p.status) &&
      p.lines.some((l) => l.cost_code_id === costCodeId)
  );
  if (pos[0]) {
    return `This budget line is linked to committed purchase order ${pos[0].number}.`;
  }
  const costs = listCostEntries(projectId).filter(
    (e) => e.cost_code_id === costCodeId
  );
  if (costs[0]) {
    return `This budget line is linked to posted cost “${costs[0].description}”.`;
  }
  if (line && Math.abs(line.committed_base) > 0.005) {
    return "This budget line is linked to committed cost.";
  }
  if (line && Math.abs(line.actual_base) > 0.005) {
    return "This budget line is linked to posted actuals.";
  }
  const cos = listChangeOrders(projectId).filter(
    (c) =>
      c.cost_code_id === costCodeId &&
      (c.status === "approved" ||
        c.status === "executed" ||
        c.status === "pending")
  );
  if (cos[0]) {
    return `This budget line is linked to change order ${cos[0].number}.`;
  }
  if (
    line &&
    Math.abs(line.revised_amount_base - line.original_amount_base) > 0.005
  ) {
    return "This budget line is linked to an approved change order.";
  }
  return null;
}

export function budgetLineDeleteBlockById(id: string): string | null {
  const line = getBudgetLine(id);
  if (!line) return "Budget line not found.";
  return budgetLineDeleteBlock(line.project_id, line.cost_code_id, line);
}

export function costEntryDeleteBlock(entry: CostEntry): string | null {
  if (entry.timesheet_id) {
    return "This cost comes from an approved timesheet. Reopen the timesheet to change it.";
  }
  if (entry.po_id) {
    const po = getPO(entry.po_id);
    return `This cost entry is linked to purchase order ${po?.number ?? entry.po_id}.`;
  }
  if (/^Opening actual brought forward/i.test(entry.description)) {
    return "This cost entry is opening actual history and cannot be deleted.";
  }
  return null;
}
