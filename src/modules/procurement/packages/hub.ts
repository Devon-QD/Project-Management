import type { Project } from "@/modules/projects/store";
import {
  stepsProgress,
  type ProgressStep,
} from "@/modules/procurement/packages/progress";
import type { ProcurementPackage } from "@/modules/procurement/packages/store";

export type ProcurementHubCard = {
  projectId: string;
  code: string;
  name: string;
  packageCount: number;
  pct: number;
  complete: boolean;
};

export function projectProcurementPct(
  packages: { steps: readonly ProgressStep[] }[]
): number {
  return stepsProgress(packages.flatMap((p) => p.steps)).pct;
}

export function isProcurementHubArchived(project: {
  procurement_hub_archived_at?: string | null;
}): boolean {
  return Boolean(project.procurement_hub_archived_at);
}

/** Incomplete (pct < 100) first, then lower % within each group, then code. */
export function compareHubCards(
  a: Pick<ProcurementHubCard, "complete" | "pct" | "code">,
  b: Pick<ProcurementHubCard, "complete" | "pct" | "code">
): number {
  if (a.complete !== b.complete) return a.complete ? 1 : -1;
  if (a.pct !== b.pct) return a.pct - b.pct;
  return a.code.localeCompare(b.code);
}

/**
 * Org hub rollup: projects with packages, not hub-archived, module on.
 * Data on archived projects is kept — this only decides what the hub lists.
 */
export function buildProcurementHubCards(input: {
  projects: readonly Project[];
  packages: readonly ProcurementPackage[];
}): ProcurementHubCard[] {
  const cards: ProcurementHubCard[] = [];
  for (const project of input.projects) {
    if (isProcurementHubArchived(project)) continue;
    if (project.procurement_enabled === false) continue;
    const pkgs = input.packages.filter((p) => p.project_id === project.id);
    if (pkgs.length === 0) continue;
    const pct = projectProcurementPct(pkgs);
    cards.push({
      projectId: project.id,
      code: project.code,
      name: project.name,
      packageCount: pkgs.length,
      pct,
      complete: pct >= 100,
    });
  }
  cards.sort(compareHubCards);
  return cards;
}
