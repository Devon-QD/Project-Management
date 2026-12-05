import { tzDateIso } from "@/lib/schedule/progress";
import { buildBurnupSeries } from "@/modules/insights/burnup";
import { buildCfdSeries } from "@/modules/insights/cfd";
import {
  compactHistogram,
  mulberry32,
  runThroughputMonteCarlo,
  throughputByDate,
} from "@/modules/insights/monte-carlo";
import {
  hasEnoughThroughputHistory,
  remainingBacklog,
  weeklyThroughputSeries,
} from "@/modules/insights/throughput";
import {
  DEFAULT_MC_SIMS,
  DEFAULT_THROUGHPUT_WEEKS,
  type BurnupPoint,
  type CfdPoint,
  type MonteCarloFinishResult,
  type ThroughputByDateResult,
  type WeeklyThroughput,
} from "@/modules/insights/types";
import {
  listProjectStatusEvents,
  listTasks,
  type Task,
  type TaskStatusEvent,
} from "@/modules/tasks/store";

export type ProjectInsights = {
  projectId: string;
  asOf: string;
  weeksWindow: number;
  historyOk: boolean;
  weekly: WeeklyThroughput[];
  remaining: number;
  completedTotal: number;
  monteCarlo: MonteCarloFinishResult | null;
  histogram: { weeks: number; label: string; count: number }[];
  burnup: BurnupPoint[];
  cfd: CfdPoint[];
};

function toSeed(projectId: string): number {
  let h = 2166136261;
  for (let i = 0; i < projectId.length; i++) {
    h ^= projectId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function buildProjectInsights(
  projectId: string,
  opts?: {
    asOf?: string;
    weeks?: number;
    sims?: number;
    events?: TaskStatusEvent[];
    tasks?: Task[];
  }
): ProjectInsights {
  const asOf = opts?.asOf ?? tzDateIso();
  const weeksWindow = opts?.weeks ?? DEFAULT_THROUGHPUT_WEEKS;
  const sims = opts?.sims ?? DEFAULT_MC_SIMS;
  const events = opts?.events ?? listProjectStatusEvents(projectId);
  const tasks = opts?.tasks ?? listTasks(projectId);
  const weekly = weeklyThroughputSeries(events, asOf, weeksWindow);
  const historyOk = hasEnoughThroughputHistory(events, asOf);
  const remaining = remainingBacklog(tasks);
  const completedTotal = weekly.reduce((s, w) => s + w.completions, 0);
  const rng = mulberry32(toSeed(projectId) ^ isoHash(asOf));

  let monteCarlo: MonteCarloFinishResult | null = null;
  if (historyOk && remaining > 0) {
    monteCarlo = runThroughputMonteCarlo({
      weekly,
      remaining,
      asOf,
      sims,
      rng,
    });
  } else if (historyOk && remaining === 0) {
    monteCarlo = runThroughputMonteCarlo({
      weekly,
      remaining: 0,
      asOf,
      sims: 1,
      rng,
    });
  }

  const forecastWeeks = monteCarlo
    ? Math.min(26, Math.max(4, monteCarlo.percentiles.p85 + 2))
    : 0;

  const burnup = buildBurnupSeries({
    events,
    tasks,
    asOf,
    forecastWeeks: historyOk ? forecastWeeks : 0,
    weekly: historyOk ? weekly : undefined,
    rng,
  });

  const cfd = buildCfdSeries({ events, tasks, asOf });

  return {
    projectId,
    asOf,
    weeksWindow,
    historyOk,
    weekly,
    remaining,
    completedTotal,
    monteCarlo,
    histogram: monteCarlo
      ? compactHistogram(monteCarlo.histogram)
      : [],
    burnup,
    cfd,
  };
}

export function runHowManyByDate(
  projectId: string,
  targetDate: string,
  opts?: { asOf?: string; weeks?: number; sims?: number }
): ThroughputByDateResult | { error: "insufficient_history" } {
  const asOf = opts?.asOf ?? tzDateIso();
  const events = listProjectStatusEvents(projectId);
  if (!hasEnoughThroughputHistory(events, asOf)) {
    return { error: "insufficient_history" };
  }
  const weekly = weeklyThroughputSeries(
    events,
    asOf,
    opts?.weeks ?? DEFAULT_THROUGHPUT_WEEKS
  );
  return throughputByDate({
    weekly,
    targetDate,
    asOf,
    sims: opts?.sims ?? DEFAULT_MC_SIMS,
    rng: mulberry32(toSeed(projectId) ^ isoHash(targetDate)),
  });
}

function isoHash(iso: string): number {
  let h = 0;
  for (let i = 0; i < iso.length; i++) h = (h * 31 + iso.charCodeAt(i)) | 0;
  return h >>> 0;
}
