import { listCostEntries } from "@/modules/budget/cost-entries";
import { listPackages } from "@/modules/procurement/packages/store";
import { listPOs, listPRs } from "@/modules/procurement/store";
import type { Project } from "@/modules/projects/store";

/** Procurement module is on unless explicitly disabled on the project. */
export function procurementEnabled(project: Project | null | undefined) {
  return project?.procurement_enabled !== false;
}

export type ProcurementFootprint = {
  packages: number;
  purchaseRequests: number;
  purchaseOrders: number;
  costEntries: number;
  total: number;
};

export function projectProcurementFootprint(projectId: string): ProcurementFootprint {
  const packages = listPackages(projectId).length;
  const purchaseRequests = listPRs(projectId).length;
  const purchaseOrders = listPOs({ project_id: projectId }).length;
  const costEntries = listCostEntries(projectId).length;
  return {
    packages,
    purchaseRequests,
    purchaseOrders,
    costEntries,
    total: packages + purchaseRequests + purchaseOrders + costEntries,
  };
}