import { dayIso, isoDay } from "@/lib/schedule/progress";
import {
  addWeeks,
  weekEndSaturday,
  weekStartMonday,
  weeksUntilDate,
} from "@/modules/insights/dates";
import {
  DEFAULT_MC_SIMS,
  type FinishPercentiles,
  type MonteCarloFinishResult,
  type PercentileKey,
  type ThroughputByDateResult,
  type WeeklyThroughput,
} from "@/modules/insights/types";

const PERCENTILE_LEVELS: { key: PercentileKey; p: number }[] = [
  { key: "p50", p: 0.5 },
  { key: "p70", p: 0.7 },
  { key: "p85", p: 0.85 },
  { key: "p95", p: 0.95 },
];

export type Rng = () => number;

/** Deterministic mulberry32 for tests. */
export function mulberry32(seed: number): Rng {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleWeekly(
  samples: number[],
  rng: Rng
): number {
  if (!samples.length) return 0;
  const i = Math.floor(rng() * samples.length);
  return samples[i] ?? 0;
}

/**
 * Percentile of a sorted ascending array (nearest-rank, 1-indexed style).
 * p in (0,1]; empty → 0.
 */
export function percentile(sortedAsc: number[], p: number): number {
  if (!sortedAsc.length) return 0;
  if (p <= 0) return sortedAsc[0]!;
  if (p >= 1) return sortedAsc[sortedAsc.length - 1]!;
  const rank = Math.ceil(p * sortedAsc.length) - 1;
  return sortedAsc[Math.max(0, Math.min(sortedAsc.length - 1, rank))]!;
}

export function finishPercentiles(finishWeeks: number[]): FinishPercentiles {
  const sorted = [...finishWeeks].sort((a, b) => a - b);
  const out = {} as FinishPercentiles;
  for (const { key, p } of PERCENTILE_LEVELS) {
    out[key] = percentile(sorted, p);
  }
  return out;
}

function histogram(finishWeeks: number[]): { weeks: number; count: number }[] {
  const map = new Map<number, number>();
  for (const w of finishWeeks) {
    map.set(w, (map.get(w) ?? 0) + 1);
  }
  return [...map.entries()]
    .sort(([a], [b]) => a - b)
    .map(([weeks, count]) => ({ weeks, count }));
}

/**
 * Throughput Monte Carlo: sample historical weekly completions with replacement
 * until the remaining backlog is cleared. This is **not** duration / CPM schedule MC.
 */
export function runThroughputMonteCarlo(input: {
  weekly: WeeklyThroughput[];
  remaining: number;
  asOf: string;
  sims?: number;
  rng?: Rng;
  /** Cap weeks per sim (safety). */
  maxWeeks?: number;
}): MonteCarloFinishResult {
  const sims = input.sims ?? DEFAULT_MC_SIMS;
  const rng = input.rng ?? Math.random;
  const maxWeeks = input.maxWeeks ?? 520;
  const samples = input.weekly.map((w) => w.completions);
  const asOfWeek = weekStartMonday(input.asOf);

  const finishWeeks: number[] = [];
  for (let i = 0; i < sims; i++) {
    let left = input.remaining;
    let weeks = 0;
    if (left <= 0) {
      finishWeeks.push(0);
      continue;
    }
    while (left > 0 && weeks < maxWeeks) {
      left -= sampleWeekly(samples, rng);
      weeks += 1;
    }
    finishWeeks.push(weeks);
  }

  const percentiles = finishPercentiles(finishWeeks);
  const finishDates = {} as Record<PercentileKey, string>;
  for (const key of Object.keys(percentiles) as PercentileKey[]) {
    const w = percentiles[key];
    // Finish by end of the w-th simulated week after asOf's week.
    const start = addWeeks(asOfWeek, Math.max(0, w - 1));
    finishDates[key] = w <= 0 ? input.asOf.slice(0, 10) : weekEndSaturday(start);
  }

  return {
    sims,
    remaining: input.remaining,
    finishWeeks,
    percentiles,
    histogram: histogram(finishWeeks),
    finishDates,
  };
}

/**
 * Reverse forecast: how many completions by `targetDate` across sims
 * (sampling weekly throughput for each intervening week).
 */
export function throughputByDate(input: {
  weekly: WeeklyThroughput[];
  targetDate: string;
  asOf: string;
  sims?: number;
  rng?: Rng;
}): ThroughputByDateResult {
  const sims = input.sims ?? DEFAULT_MC_SIMS;
  const rng = input.rng ?? Math.random;
  const weeks = weeksUntilDate(input.asOf, input.targetDate);
  const samples = input.weekly.map((w) => w.completions);
  const counts: number[] = [];
  for (let i = 0; i < sims; i++) {
    let total = 0;
    for (let w = 0; w < weeks; w++) {
      total += sampleWeekly(samples, rng);
    }
    counts.push(total);
  }
  const sorted = [...counts].sort((a, b) => a - b);
  const percentiles = {} as FinishPercentiles;
  for (const { key, p } of PERCENTILE_LEVELS) {
    percentiles[key] = percentile(sorted, p);
  }
  return {
    targetDate: input.targetDate.slice(0, 10),
    weeks,
    sims,
    counts,
    percentiles,
  };
}

/** Projected cumulative completed count after `weeks` at a percentile throughput. */
export function projectedCompletedAtWeeks(
  weekly: WeeklyThroughput[],
  currentCompleted: number,
  weeks: number,
  percentileKey: PercentileKey,
  sims = 2000,
  rng: Rng = Math.random
): number {
  if (weeks <= 0) return currentCompleted;
  const samples = weekly.map((w) => w.completions);
  const totals: number[] = [];
  for (let i = 0; i < sims; i++) {
    let t = 0;
    for (let w = 0; w < weeks; w++) t += sampleWeekly(samples, rng);
    totals.push(t);
  }
  totals.sort((a, b) => a - b);
  const p = PERCENTILE_LEVELS.find((x) => x.key === percentileKey)?.p ?? 0.5;
  return currentCompleted + percentile(totals, p);
}

/** Calendar finish date after `weeks` simulated weeks from asOf. */
export function finishDateAfterWeeks(asOf: string, weeks: number): string {
  if (weeks <= 0) return asOf.slice(0, 10);
  const start = addWeeks(weekStartMonday(asOf), weeks - 1);
  return weekEndSaturday(start);
}

/** Compact histogram for charts — merge into ~24 bins if needed. */
export function compactHistogram(
  hist: { weeks: number; count: number }[],
  maxBins = 24
): { weeks: number; label: string; count: number }[] {
  if (hist.length <= maxBins) {
    return hist.map((h) => ({
      weeks: h.weeks,
      label: String(h.weeks),
      count: h.count,
    }));
  }
  const min = hist[0]!.weeks;
  const max = hist[hist.length - 1]!.weeks;
  const width = Math.max(1, Math.ceil((max - min + 1) / maxBins));
  const bins: { weeks: number; label: string; count: number }[] = [];
  for (let lo = min; lo <= max; lo += width) {
    const hi = Math.min(max, lo + width - 1);
    let count = 0;
    for (const h of hist) {
      if (h.weeks >= lo && h.weeks <= hi) count += h.count;
    }
    bins.push({
      weeks: lo,
      label: lo === hi ? String(lo) : `${lo}–${hi}`,
      count,
    });
  }
  return bins;
}

/** Days from asOf to a finish date (for burnup x-axis extension). */
export function daysFrom(asOf: string, to: string): number {
  return isoDay(to) - isoDay(asOf);
}

export function addDays(iso: string, days: number): string {
  return dayIso(isoDay(iso) + days);
}
