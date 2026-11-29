import { describe, expect, it } from "vitest";

import {
  finishPercentiles,
  mulberry32,
  percentile,
  runThroughputMonteCarlo,
  throughputByDate,
} from "@/modules/insights/monte-carlo";
import type { WeeklyThroughput } from "@/modules/insights/types";

const weekly = (n: number[]): WeeklyThroughput[] =>
  n.map((completions, i) => ({
    weekStart: `2026-01-${String(5 + i * 7).padStart(2, "0")}`,
    completions,
  }));

describe("monte carlo throughput sampling", () => {
  it("percentile nearest-rank", () => {
    expect(percentile([1, 2, 3, 4], 0.5)).toBe(2);
    expect(percentile([1, 2, 3, 4], 1)).toBe(4);
    expect(percentile([], 0.5)).toBe(0);
  });

  it("finishes in 0 weeks when backlog is empty", () => {
    const result = runThroughputMonteCarlo({
      weekly: weekly([2, 3, 1]),
      remaining: 0,
      asOf: "2026-01-25",
      sims: 100,
      rng: mulberry32(1),
    });
    expect(result.percentiles.p50).toBe(0);
    expect(result.finishWeeks.every((w) => w === 0)).toBe(true);
  });

  it("constant throughput of 2 clears 10 remaining in 5 weeks", () => {
    const result = runThroughputMonteCarlo({
      weekly: weekly([2, 2, 2, 2]),
      remaining: 10,
      asOf: "2026-01-25",
      sims: 500,
      rng: mulberry32(42),
    });
    expect(result.percentiles.p50).toBe(5);
    expect(result.percentiles.p95).toBe(5);
    expect(finishPercentiles(result.finishWeeks).p50).toBe(5);
  });

  it("reverse how-many-by-date with fixed throughput", () => {
    // asOf 2026-01-19 (Mon) → target 2026-02-02 (Mon) = 2 weeks
    const result = throughputByDate({
      weekly: weekly([3, 3, 3]),
      asOf: "2026-01-19",
      targetDate: "2026-02-02",
      sims: 200,
      rng: mulberry32(7),
    });
    expect(result.weeks).toBe(2);
    expect(result.percentiles.p50).toBe(6);
  });
});
