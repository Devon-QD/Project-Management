/**
 * Earned Schedule (Lipke): progress measured in time instead of money.
 *
 * ES is the point in the plan where the planned % equals the % earned so
 * far; AT is the time that has actually passed. SPI(t) = ES ÷ AT. Unlike
 * EV ÷ PV, which always ends at 1.00, SPI(t) stays below 1.00 when the work
 * finishes late, because AT stops at the actual finish.
 *
 * All times are calendar days from the start of the plan's first day.
 */
export type EarnedSchedule = {
  /** Earned schedule: days of the plan achieved. */
  es: number;
  /** Actual time: days passed, to the as-of point or the actual finish. */
  at: number;
  /** ES − AT, in days (negative = behind). */
  svT: number;
  /** ES ÷ AT. */
  spiT: number;
  /** The plan's full length in days. */
  plannedDays: number;
};

const EPS = 1e-9;

/** First whole day in [lo, hi] where `ok` holds (it stays true from then on); hi + 1 when none. */
function firstDay(lo: number, hi: number, ok: (day: number) => boolean) {
  let a = lo;
  let b = hi + 1;
  while (a < b) {
    const mid = Math.floor((a + b) / 2);
    if (ok(mid)) b = mid;
    else a = mid + 1;
  }
  return a;
}

/**
 * Null when there is nothing to measure: no plan, or it has not started.
 * Days are day numbers (`isoDay`).
 */
export function earnedSchedule(input: {
  /** Planned % (0–100) at the end of a day; must never fall. */
  plannedAt: (day: number) => number;
  /** Days that enclose the plan. */
  lo: number;
  hi: number;
  earnedPct: number;
  asOf: number;
  /** Share of the as-of day that has passed (1 = its end). */
  asOfShare?: number;
  /** The day the last work finished, when all of it is done. */
  finishedOn?: number | null;
}): EarnedSchedule | null {
  const { plannedAt, lo, hi } = input;
  const total = plannedAt(hi);
  if (!(total > 0)) return null;
  const start = firstDay(lo, hi, (d) => plannedAt(d) > EPS);
  const end = firstDay(lo, hi, (d) => plannedAt(d) >= total - EPS);
  const plannedDays = end - start + 1;

  const done = input.earnedPct >= 100 - 1e-6;
  const asOfPoint = input.asOf - start + (input.asOfShare ?? 1);
  const at =
    done && input.finishedOn != null
      ? Math.min(asOfPoint, input.finishedOn - start + 1)
      : asOfPoint;
  if (!(at > 0)) return null;

  const earned = Math.min(total, Math.max(0, input.earnedPct));
  let es: number;
  if (done || earned >= total - EPS) es = plannedDays;
  else if (earned <= EPS) es = 0;
  else {
    const day = firstDay(start, end, (d) => plannedAt(d) >= earned - EPS);
    const before = day > start ? plannedAt(day - 1) : 0;
    const step = plannedAt(day) - before;
    es = day - start + (step > 0 ? Math.min(1, (earned - before) / step) : 1);
    // Days with no planned work (weekends): the plan stands still there, so
    // work that is on plan is on plan for all of them.
    if (at > es) {
      const next = firstDay(start, end, (d) => plannedAt(d) > earned + EPS);
      es = Math.max(es, Math.min(at, next - start));
    }
  }
  return { es, at, svT: es - at, spiT: es / at, plannedDays };
}

/** "3.5 days behind", "2.0 days ahead" or "On plan". */
export function formatDaysVariance(days: number): string {
  if (Math.abs(days) < 0.05) return "On plan";
  return `${Math.abs(days).toFixed(1)} days ${days < 0 ? "behind" : "ahead"}`;
}
