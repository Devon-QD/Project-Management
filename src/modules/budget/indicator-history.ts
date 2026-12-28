/**
 * Daily record of each project's indicators, so trends show what was known
 * on the day instead of being worked out again from today's tasks.
 */
import { projectKpis } from "@/lib/dashboard/kpis";
import type { Queryable } from "@/lib/persistence/db";
import { tzDateIso } from "@/lib/schedule/progress";
import { projectEvm } from "@/modules/budget/evm";
import { isActivePortfolioProject } from "@/modules/projects/complete";
import { listProjects, type Project } from "@/modules/projects/store";
import { baselineDatesFor } from "@/modules/schedule/baselines";
import { listTasks } from "@/modules/tasks/store";

/** Collections the figures are worked out from (reloaded before the job runs). */
export const INDICATOR_HISTORY_COLLECTIONS = [
  "projects",
  "tasks",
  "task_dependencies",
  "schedule_baselines",
  "schedule_calendars",
  "schedule_resources",
  "schedule_resource_rates",
  "schedule_assignments",
  "schedule_assignment_days",
  "budget_lines",
  "cost_entries",
  "forecast_lines",
  "purchase_orders",
  "purchase_order_lines",
  "change_orders",
] as const;

/** Null when the project has neither tasks nor money to measure. */
export function indicatorRow(project: Pick<Project, "id" | "org_id">, today: string) {
  const tasks = listTasks(project.id);
  const evm = projectEvm(project.id);
  if (!tasks.length && evm.bac <= 0 && evm.ac <= 0) return null;
  const kpis = projectKpis(tasks, baselineDatesFor(tasks), today);
  // The same rules as the Cost page: no figure rather than a misleading 1.00.
  const costed = evm.ac > 0;
  return {
    project_id: project.id,
    day: today,
    org_id: project.org_id,
    as_of: evm.asOf.slice(0, 10),
    method: evm.method,
    baseline_name: evm.baselineName,
    health: kpis.health,
    overdue: kpis.overdueCount,
    pct_planned: evm.plannedPct,
    pct_earned: evm.earnedPct,
    bac: evm.bac,
    pv: evm.pv,
    ev: evm.ev,
    ac: evm.ac,
    spi: evm.pv > 0 ? evm.spi : null,
    cpi: costed ? evm.cpi : null,
    tcpi: evm.tcpi,
    eac: costed ? evm.eac : null,
    es_days: evm.earned?.es ?? null,
    at_days: evm.earned?.at ?? null,
    planned_days: evm.earned?.plannedDays ?? null,
    spi_t: evm.earned?.spiT ?? null,
  };
}

/** Record today for every active project. A second run the same day replaces the first. */
export async function recordIndicatorHistory(db: Queryable, today = tzDateIso()) {
  let recorded = 0;
  let failed = 0;
  for (const project of listProjects().filter(isActivePortfolioProject)) {
    // One project's failure must not cost the others their day.
    try {
      const row = indicatorRow(project, today);
      if (!row) continue;
      const cols = Object.keys(row);
      await db.query(
        `INSERT INTO project_indicator_history (${cols.join(", ")})
         VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})
         ON CONFLICT (project_id, day) DO UPDATE SET recorded_at = now(), ${cols
           .slice(2)
           .map((c) => `${c} = EXCLUDED.${c}`)
           .join(", ")}`,
        Object.values(row)
      );
      recorded += 1;
    } catch (err) {
      failed += 1;
      console.error(`[indicator-history] project ${project.id} failed:`, err);
    }
  }
  // Nothing saved at all: let the next tick try again.
  if (failed && !recorded) throw new Error(`indicator history: all ${failed} project(s) failed`);
  return { day: today, recorded, failed };
}

export type IndicatorPoint = {
  day: string;
  spi: number | null;
  spi_t: number | null;
  cpi: number | null;
  eac: number | null;
  pct_earned: number;
};

/** The project's last year of recorded days, oldest first. */
export async function listIndicatorHistory(
  db: Queryable | null,
  projectId: string
): Promise<IndicatorPoint[]> {
  if (!db) return [];
  const { rows } = await db.query<IndicatorPoint>(
    `SELECT day::text AS day, spi, spi_t, cpi, eac, pct_earned
       FROM project_indicator_history
      WHERE project_id = $1
      ORDER BY project_indicator_history.day DESC
      LIMIT 366`,
    [projectId]
  );
  return rows.reverse();
}
