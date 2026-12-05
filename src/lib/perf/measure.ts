/**
 * Timing helpers for engine benchmarks: run a function several times and
 * report median, p95 and worst case (the owner asked for all three).
 */

export type Timing = {
  runs: number;
  min: number;
  median: number;
  p95: number;
  max: number;
};

/** Nearest-rank percentile of sorted samples (p in 0..100). */
export function percentile(sorted: readonly number[], p: number): number {
  if (!sorted.length) return 0;
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))]!;
}

export function summarize(samples: readonly number[]): Timing {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    runs: sorted.length,
    min: sorted[0] ?? 0,
    median: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    max: sorted.at(-1) ?? 0,
  };
}

/**
 * Time `fn` `runs` times after `warmup` untimed runs. Returns the timing and
 * the last result (so callers can check it and the work is not optimised away).
 */
export function timeIt<T>(fn: () => T, runs = 5, warmup = 1): { timing: Timing; result: T } {
  let result!: T;
  for (let i = 0; i < warmup; i++) result = fn();
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    result = fn();
    samples.push(performance.now() - t0);
  }
  return { timing: summarize(samples), result };
}

/** Bytes of a value as JSON (what a server action or API sends). */
export function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value) ?? "", "utf8");
}

export const ms = (n: number) => (n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2));
