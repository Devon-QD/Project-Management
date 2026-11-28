import { computeEvm, type EvmResult } from "@/lib/evm";
import {
  type BaselineDates,
  isoDay,
  plannedPctAt,
  tzDateIso,
  weightedPctExact,
} from "@/lib/schedule/progress";
import { projectLedger } from "@/modules/budget/ledger";
import { listBaselines } from "@/modules/schedule/baselines";
import { listTasks } from "@/modules/tasks/store";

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

export type ProjectEvm = EvmResult & {
  plannedPct: number;
  earnedPct: number;
  baselineName: string | null;
  asOf: string;
};

/**
 * Earned value from real data: BAC = revised budget, PV = BAC × planned %
 * at the as-of date from baseline dates (duration-weighted), EV = BAC ×
 * duration-weighted % complete, AC = cost entries (ledger actual).
 */
export function projectEvm(projectId: string, asOf = tzDateIso()): ProjectEvm {
  const tasks = listTasks(projectId);
  const ledger = projectLedger(projectId);
  const baseline = latestBaseline(projectId);
  const bac = ledger.totals.revised;
  const plannedPct = tasks.length
    ? plannedPctAt(tasks, isoDay(asOf), baseline?.dates)
    : 0;
  const earnedPct = weightedPctExact(tasks);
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
    baselineName: baseline?.name ?? null,
    asOf,
  };
}
