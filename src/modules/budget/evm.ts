import { computeEvm, type EvmResult } from "@/lib/evm";
import { costThrough } from "@/lib/schedule/cost-loading";
import {
  type BaselineDates,
  isoDay,
  plannedPctAt,
  tzDateIso,
  tzMomentIso,
  weightedPctExact,
} from "@/lib/schedule/progress";
import { projectLedger } from "@/modules/budget/ledger";
import { projectBaselineCost } from "@/modules/budget/schedule-cost";
import { listBaselines } from "@/modules/schedule/baselines";
import { partDayOn, projectStatusDate } from "@/modules/schedule/part-day-server";
import { listTasks, type Task } from "@/modules/tasks/store";

/** Latest saved schedule baseline as a task-id → dates map (null if none). */
export function latestBaseline(projectId: string): {
  name: string;
  created_at: string;
  dates: BaselineDates;
} | null {
  const list = listBaselines(projectId);
  const b = [...list].sort((x, y) => y.created_at.localeCompare(x.created_at))[0];
  if (!b) return null;
  return {
    name: b.name,
    created_at: b.created_at,
    dates: new Map(b.tasks.map((t) => [t.id, { start: t.start_date, end: t.end_date }])),
  };
}

/**
 * How planned and earned % were worked out:
 * - `cost_loaded`: from the baseline's schedule cost (resources × rates on
 *   the baseline dates), each task weighted by its cost;
 * - `duration`: from task durations (no baseline, or it carries no cost).
 */
export type EvmMethod = "cost_loaded" | "duration";

export type ProjectEvm = EvmResult & {
  plannedPct: number;
  earnedPct: number;
  baselineName: string | null;
  asOf: string;
  method: EvmMethod;
  /** Cost-loaded only: the baseline's schedule cost, in full and up to the as-of date. */
  baselineCost: number | null;
  plannedCost: number | null;
};

const pctOf = (t: Task) => (t.status === "done" ? 100 : Math.min(100, Math.max(0, t.progress)));

/**
 * Earned value from real data. BAC = revised budget, AC = cost entries
 * (ledger actual).
 *
 * When the latest baseline carries schedule cost, PV = BAC × the share of
 * that cost planned by the as-of date, and EV = BAC × % complete weighted by
 * each task's baseline cost. Otherwise PV = BAC × planned % from baseline
 * dates (duration-weighted) and EV = BAC × duration-weighted % complete.
 * Planned and earned use the same weights either way, so SPI is 1.00 when
 * the work goes to plan.
 */
export function projectEvm(projectId: string, asOf = projectStatusDate(projectId)): ProjectEvm {
  const tasks = listTasks(projectId);
  const ledger = projectLedger(projectId);
  const bac = ledger.totals.revised;
  const day = asOf.slice(0, 10);
  const loaded = projectBaselineCost(projectId, { today: day, tasks });

  let plannedPct: number;
  let earnedPct: number;
  let method: EvmMethod = "duration";
  let baselineName: string | null;
  let baselineCost: number | null = null;
  let plannedCost: number | null = null;

  if (loaded) {
    const { cost } = loaded;
    const timed = cost.total - cost.undated;
    plannedCost = costThrough(cost, day);
    baselineCost = cost.total;
    plannedPct = timed > 0 ? Math.min(100, (plannedCost / timed) * 100) : 0;
    let earned = 0;
    for (const t of tasks) earned += (cost.byTask[t.id] ?? 0) * pctOf(t);
    earnedPct = earned / cost.total;
    method = "cost_loaded";
    baselineName = loaded.name;
  } else {
    const baseline = latestBaseline(projectId);
    // Part-day scheduling (1.25): today's status point is the time now.
    const now = partDayOn(projectId) && day === tzDateIso() ? tzMomentIso().slice(11, 16) : null;
    plannedPct = tasks.length ? plannedPctAt(tasks, isoDay(asOf), baseline?.dates, now) : 0;
    earnedPct = weightedPctExact(tasks);
    baselineName = baseline?.name ?? null;
  }

  const evm = computeEvm({
    bac,
    pv: (bac * plannedPct) / 100,
    ev: (bac * earnedPct) / 100,
    ac: ledger.totals.actual,
  });
  return {
    ...evm,
    plannedPct,
    earnedPct,
    baselineName,
    asOf,
    method,
    baselineCost,
    plannedCost,
  };
}
