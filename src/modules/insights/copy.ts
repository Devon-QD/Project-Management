import { formatIsoDate } from "@/lib/format";
import type { FinishPercentiles, PercentileKey } from "@/modules/insights/types";

/** Framing: throughput of completions — not schedule-duration Monte Carlo. */
export const FORECAST_DISCLAIMER =
  "This forecast samples how many tasks you finish per week (throughput), not task durations or the critical-path schedule. It answers “at this completion rate, when might the remaining work clear?” — not “how long will each bar take.”";

export const FORECAST_EMPTY_HISTORY =
  "Need at least 4 weeks of status history before a throughput forecast is useful. Keep moving tasks on the board — each status change is recorded — then come back.";

export const FORECAST_EMPTY_BACKLOG =
  "No open tasks left in scope. Throughput history still appears below; there is nothing left to forecast.";

const P_LABEL: Record<PercentileKey, string> = {
  p50: "P50 (half of simulations)",
  p70: "P70",
  p85: "P85",
  p95: "P95 (most cautious of these)",
};

export function plainLanguageFinish(
  key: PercentileKey,
  weeks: number,
  finishDate: string,
  remaining: number
): string {
  const when =
    weeks <= 0
      ? "already clear in this model"
      : weeks === 1
        ? `about 1 week (by ${formatIsoDate(finishDate)})`
        : `about ${weeks} weeks (by ${formatIsoDate(finishDate)})`;
  if (key === "p50") {
    return `Half of the ${remaining} remaining-task simulations finish in ${when}.`;
  }
  if (key === "p70") {
    return `70% of simulations finish in ${when}.`;
  }
  if (key === "p85") {
    return `85% of simulations finish in ${when}.`;
  }
  return `95% of simulations finish in ${when}.`;
}

export function plainLanguageByDate(
  percentiles: FinishPercentiles,
  targetDate: string,
  weeks: number
): string {
  if (weeks <= 0) {
    return `That date is today or earlier — no future weeks to sample.`;
  }
  return `By ${formatIsoDate(targetDate)} (${weeks} week${weeks === 1 ? "" : "s"}): P50 ≈ ${percentiles.p50} tasks completed, P85 ≈ ${percentiles.p85}, P95 ≈ ${percentiles.p95} (from historical weekly throughput).`;
}

export function percentileLabel(key: PercentileKey): string {
  return P_LABEL[key];
}
