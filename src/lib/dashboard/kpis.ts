import {
  assessHealth,
  type BaselineDates,
  overdueTasks,
  type HealthKeyRag,
  sCurve,
  scheduleLeaves,
  scheduleVariance,
  tzDateIso,
  weightedPctComplete,
  weightedPctExact,
} from "@/lib/schedule/progress";
import type { Project } from "@/modules/projects/store";
import { projectCriticalIds } from "@/modules/schedule/project-cpm";
import { isAtRisk } from "@/modules/tasks/at-risk";
import type { Task } from "@/modules/tasks/store";

export type ProjectHealthKpis = {
  taskCount: number;
  doneCount: number;
  inProgressCount: number;
  blockedCount: number;
  overdueCount: number;
  /** Duration-weighted (see `@/lib/schedule/progress`). */
  pctComplete: number;
  /** Unrounded duration-weighted % (0–100). */
  pctCompleteExact: number;
  /** "na" when the project has no tasks to rate. */
  health: HealthKeyRag;
  healthReasons: string[];
};

/**
 * Schedule-only KPIs (the project report adds CPI to the same assessment).
 * SPI is measured against the saved baseline, as in the report: against the
 * current dates, moving late work later would make it look on plan. The
 * baseline has to be given (`baselineDatesFor`); null = none saved, and the
 * current dates are the plan.
 */
export function projectKpis(
  tasks: Task[],
  baseline: BaselineDates | null,
  asOf = tzDateIso()
): ProjectHealthKpis {
  const leaves = scheduleLeaves(tasks);
  const taskCount = leaves.length;
  const doneCount = leaves.filter((t) => t.status === "done").length;
  const inProgressCount = leaves.filter((t) => t.status === "in_progress").length;
  const blockedCount = leaves.filter((t) => t.status === "blocked").length;
  const overdue = overdueTasks(tasks, asOf);
  // The Gantt's critical path (only needed when something is overdue).
  const critical = overdue.length ? projectCriticalIds(tasks) : new Set<string>();
  const sv = scheduleVariance(tasks, { asOf, baseline: baseline ?? undefined });
  const { health, reasons } = assessHealth({
    taskCount,
    spi: sv.spi,
    overdueCount: overdue.length,
    criticalOverdueCount: overdue.filter((t) => critical.has(t.id)).length,
    blockedCount,
    atRiskCount: leaves.filter((t) => isAtRisk(t)).length,
  });
  return {
    taskCount,
    doneCount,
    inProgressCount,
    blockedCount,
    overdueCount: overdue.length,
    pctComplete: weightedPctComplete(tasks),
    pctCompleteExact: weightedPctExact(tasks),
    health,
    healthReasons: reasons,
  };
}

/** Duration-weighted planned vs actual S-curve (percent, 0–100). */
export function sCurvePoints(
  tasks: Task[],
  baseline: BaselineDates | null,
  asOf = tzDateIso()
): { date: string; planned: number; actual: number | null }[] {
  return sCurve(tasks, { asOf, baseline: baseline ?? undefined, maxPoints: 16 });
}

export function portfolioSummary(
  projects: Project[],
  tasksByProject: Map<string, Task[]>,
  baselineOf: (tasks: Task[]) => BaselineDates | null
) {
  return projects.map((p) => {
    const tasks = tasksByProject.get(p.id) ?? [];
    const kpis = projectKpis(tasks, baselineOf(tasks));
    return {
      id: p.id,
      code: p.code,
      name: p.name,
      status: p.status,
      ...kpis,
    };
  });
}

/** Portfolio KPI cards that filter the project list. */
export const PORTFOLIO_FILTERS = ["all", "on_track", "at_risk", "overdue"] as const;
export type PortfolioFilter = (typeof PORTFOLIO_FILTERS)[number];

export function matchesPortfolioFilter(
  row: Pick<ProjectHealthKpis, "health" | "overdueCount">,
  filter: PortfolioFilter | null
): boolean {
  if (!filter || filter === "all") return true;
  if (filter === "on_track") return row.health === "green";
  if (filter === "at_risk") return row.health === "amber" || row.health === "red";
  return row.overdueCount > 0;
}

/** Click the active card again to clear. */
export function togglePortfolioFilter(
  current: PortfolioFilter | null,
  next: PortfolioFilter
): PortfolioFilter | null {
  return current === next ? null : next;
}
