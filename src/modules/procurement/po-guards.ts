import { listCostEntries } from "@/modules/budget/cost-entries";
import { COMMITTED_PO_STATUSES } from "@/modules/budget/ledger";
import { listPackages } from "@/modules/procurement/packages/store";
import { getPO } from "@/modules/procurement/store";

const COMMITTED = new Set<string>(COMMITTED_PO_STATUSES);
const ACTIVE_PACKAGE_STATUSES = new Set(["draft", "active", "awarded"]);

export function poDeleteBlockReason(poId: string): string | null {
  const po = getPO(poId);
  if (!po) return "Purchase order not found.";
  if (COMMITTED.has(po.status)) {
    return `This purchase order is committed (${po.status}) and cannot be deleted.`;
  }
  const costs = listCostEntries(po.project_id).filter((e) => e.po_id === po.id);
  if (costs.length) {
    return "This purchase order has posted cost and cannot be deleted.";
  }
  const taskIds = new Set(po.task_ids);
  if (taskIds.size) {
    const pkg = listPackages(po.project_id).find(
      (p) =>
        ACTIVE_PACKAGE_STATUSES.has(p.status) &&
        Boolean(p.task_id && taskIds.has(p.task_id))
    );
    if (pkg) {
      return `This purchase order is linked to procurement package “${pkg.title}”.`;
    }
  }
  return null;
}

export function poUpdateBlockReason(poId: string): string | null {
  const po = getPO(poId);
  if (!po) return "Purchase order not found.";
  if (COMMITTED.has(po.status)) {
    return `This purchase order is committed (${po.status}) and cannot be edited.`;
  }
  const costs = listCostEntries(po.project_id).filter((e) => e.po_id === po.id);
  if (costs.length) {
    return "This purchase order has posted cost and cannot be edited.";
  }
  return null;
}
