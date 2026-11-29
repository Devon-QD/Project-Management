import type { TaskStatus } from "@/modules/tasks/store";

/** Minimal event shape consumed by forecasting / CFD / burnup (SoT: task_status_events). */
export type StatusEventLike = {
  task_id: string;
  from_status: TaskStatus | null;
  to_status: TaskStatus;
  changed_at: string;
};

export type TaskLike = {
  id: string;
  status: TaskStatus;
  parent_id?: string | null;
  deleted_at?: string | null;
};

/** Board column order for CFD (matches TaskBoard). */
export const CFD_BOARD_STATUSES: readonly TaskStatus[] = [
  "todo",
  "in_progress",
  "blocked",
  "done",
] as const;

export const CFD_STATUS_LABEL: Record<TaskStatus, string> = {
  todo: "To do",
  in_progress: "In progress",
  blocked: "Blocked",
  done: "Done",
  cancelled: "Cancelled",
  na: "N/A",
};

/** Board-aligned colours (SPEC §6 + board columns). */
export const CFD_STATUS_COLOR: Record<TaskStatus, string> = {
  todo: "#94A3B8",
  in_progress: "#2563EB",
  blocked: "#DC2626",
  done: "#16A34A",
  cancelled: "#475569",
  na: "#71717A",
};

export const DEFAULT_THROUGHPUT_WEEKS = 12;
export const MIN_THROUGHPUT_WEEKS = 4;
export const DEFAULT_MC_SIMS = 10_000;

export type WeeklyThroughput = {
  weekStart: string;
  completions: number;
};

export type PercentileKey = "p50" | "p70" | "p85" | "p95";

export type FinishPercentiles = Record<PercentileKey, number>;

export type MonteCarloFinishResult = {
  sims: number;
  remaining: number;
  /** Weeks from as-of until finish (integer ≥ 0). */
  finishWeeks: number[];
  percentiles: FinishPercentiles;
  /** Histogram bins: weeks → count of sims. */
  histogram: { weeks: number; count: number }[];
  /** Finish calendar date (week-end Saturday) per percentile, YYYY-MM-DD. */
  finishDates: Record<PercentileKey, string>;
};

export type ThroughputByDateResult = {
  targetDate: string;
  weeks: number;
  sims: number;
  /** Completions by target date across sims. */
  counts: number[];
  percentiles: FinishPercentiles;
};

export type BurnupPoint = {
  date: string;
  scope: number;
  completed: number;
  /** Optional forecast overlays (absolute completed count). */
  p50?: number;
  p85?: number;
};

export type CfdPoint = {
  date: string;
  counts: Partial<Record<TaskStatus, number>>;
};
