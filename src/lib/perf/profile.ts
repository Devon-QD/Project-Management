/**
 * Enterprise performance mode (Phase 12): how to render and load a
 * schedule, chosen from its size and shape, the viewport, the device and
 * measured frame times.
 *
 * It chooses *how*, never *whether*: every profile shows every task, link,
 * resource and figure, and every calculation runs on the full project with
 * the same engines. A large project gets virtual rows, links drawn only
 * where they can be seen, resource load as summaries plus the visible
 * range, incremental CPM and delta refreshes; a small one renders all of it
 * at once because that is already fast. No feature is withheld because a
 * project is big.
 *
 * Pure, so the server (what to send) and the browser (how to draw) choose
 * the same way.
 */

export type ScheduleStats = {
  tasks: number;
  links: number;
  assignments: number;
  /** First start to last finish, in days. */
  timelineDays: number;
  resources?: number;
};

export type DeviceStats = {
  /** Rows that fit in the visible chart. */
  visibleRows?: number | null;
  /** `navigator.deviceMemory` (GiB, coarse), when the browser says. */
  deviceMemoryGb?: number | null;
  /** `navigator.hardwareConcurrency`. */
  cores?: number | null;
  /** 95th-percentile frame time measured while scrolling (ms). */
  frameP95Ms?: number | null;
};

export type PerformanceProfile = {
  tier: "standard" | "large" | "enterprise";
  /** Gantt and table rows: all mounted, or only the visible window plus overscan. */
  rows: { mode: "all" | "virtual"; overscan: number };
  /** Dependency lines: every link drawn, or only links with an end in view (all still calculated). */
  links: "all" | "visible";
  /** Bars and grid: DOM, or a canvas layer under accessible DOM controls (a recommendation for the Gantt). */
  timeline: "dom" | "canvas";
  /** Resource load sent to the browser: every day cell, or summaries plus the visible range. */
  resourceLoad: "cells" | "summary";
  /** Heatmap detail when zoomed out to the whole project. */
  heatmapDetail: "day" | "week" | "month";
  /** CPM after an edit: whole pass, or only what the edit reaches (same results either way). */
  cpm: "full" | "incremental";
  /** After a live change: refetch the schedule, or apply the changed rows. */
  liveRefresh: "full" | "delta";
  /** Plain words: why each choice was made. */
  reasons: string[];
};

/** Above this many tasks rows are virtual (the Gantt already virtualises from about here). */
const VIRTUAL_ROWS_FROM = 300;
/** Links drawn: past this many, only those in view. */
const VISIBLE_LINKS_FROM = 1500;
/** Day cells the browser can take comfortably (≈ 1.5 MB as JSON). */
const DAY_CELLS_LIMIT = 12_000;
/** A frame slower than this at p95 means the device is struggling (≈ 30 fps). */
const SLOW_FRAME_MS = 33;

/**
 * The profile for a schedule on a device. See the file comment: it only
 * ever changes how things are drawn and sent.
 */
export function selectPerformanceProfile(stats: ScheduleStats, device: DeviceStats = {}): PerformanceProfile {
  const reasons: string[] = [];
  const tasks = Math.max(0, stats.tasks);
  const links = Math.max(0, stats.links);
  const density = tasks ? links / tasks : 0;
  // Resource-day cells the day engine would send: assignments × their
  // average working days, bounded by the timeline (a rough upper bound).
  const avgSpan = Math.min(60, Math.max(1, stats.timelineDays / Math.max(1, tasks / 20)));
  const dayCells = stats.assignments * avgSpan;
  const lowMemory = device.deviceMemoryGb != null && device.deviceMemoryGb > 0 && device.deviceMemoryGb <= 4;
  const fewCores = device.cores != null && device.cores > 0 && device.cores <= 4;
  const slowFrames = device.frameP95Ms != null && device.frameP95Ms > SLOW_FRAME_MS;
  const weakDevice = lowMemory || fewCores || slowFrames;

  const tier: PerformanceProfile["tier"] =
    tasks >= 5000 || links >= 10_000 || dayCells >= 200_000 ? "enterprise" : tasks >= 1000 || links >= 2000 ? "large" : "standard";
  if (tier !== "standard") reasons.push(`${tasks.toLocaleString("en-GB")} tasks and ${links.toLocaleString("en-GB")} links`);

  const virtual = tasks > VIRTUAL_ROWS_FROM || (weakDevice && tasks > 100);
  const visible = Math.max(10, device.visibleRows ?? 20);
  // A screen and a half of rows either side, fewer on a struggling device.
  const overscan = virtual ? Math.max(6, Math.min(40, Math.round(visible * (weakDevice ? 0.5 : 1.5)))) : 0;
  if (virtual) reasons.push(`rows drawn as they come into view (${overscan} rows either side)`);

  const linkMode: PerformanceProfile["links"] = links > VISIBLE_LINKS_FROM || (weakDevice && links > 500) || density > 3 ? "visible" : "all";
  if (linkMode === "visible") reasons.push("links drawn where they can be seen; every link still counts in the schedule");

  const canvas = tasks >= 2500 || (slowFrames && tasks >= 500);
  if (canvas) reasons.push(slowFrames ? "frames were slow, so bars draw on a canvas" : "bars and grid draw on a canvas");

  const resourceLoad: PerformanceProfile["resourceLoad"] = dayCells > DAY_CELLS_LIMIT || weakDevice ? "summary" : "cells";
  if (resourceLoad === "summary") reasons.push("resource load as weekly and monthly peaks, with days for the visible range");

  const years = stats.timelineDays / 365.25;
  const heatmapDetail: PerformanceProfile["heatmapDetail"] = years > 8 ? "month" : years > 0.5 ? "week" : "day";

  const cpm: PerformanceProfile["cpm"] = tasks >= 1000 ? "incremental" : "full";
  if (cpm === "incremental") reasons.push("edits recalculate only the tasks they reach (the same results as a full pass)");

  const liveRefresh: PerformanceProfile["liveRefresh"] = tasks >= 500 ? "delta" : "full";

  return {
    tier,
    rows: { mode: virtual ? "virtual" : "all", overscan },
    links: linkMode,
    timeline: canvas ? "canvas" : "dom",
    resourceLoad,
    heatmapDetail,
    cpm,
    liveRefresh,
    reasons,
  };
}

/**
 * A schedule's stats from its rows (server or client): tasks, links,
 * assignments and the first-to-last-date span.
 */
export function scheduleStats(input: {
  tasks: readonly { start_date?: string | null; end_date?: string | null; dependencies?: readonly unknown[] | null }[];
  assignments?: number;
  resources?: number;
}): ScheduleStats {
  let links = 0;
  let first = "";
  let last = "";
  for (const t of input.tasks) {
    links += t.dependencies?.length ?? 0;
    const s = t.start_date?.slice(0, 10);
    const f = (t.end_date ?? t.start_date)?.slice(0, 10);
    if (s && (!first || s < first)) first = s;
    if (f && (!last || f > last)) last = f;
  }
  const days = first && last ? Math.max(0, Math.round((Date.parse(`${last}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / 86_400_000) + 1) : 0;
  return {
    tasks: input.tasks.length,
    links,
    assignments: input.assignments ?? 0,
    timelineDays: Number.isFinite(days) ? days : 0,
    resources: input.resources,
  };
}

/** p95 of frame intervals (ms) from `requestAnimationFrame` timestamps. */
export function frameP95(timestamps: readonly number[]): number | null {
  if (timestamps.length < 10) return null;
  const gaps: number[] = [];
  for (let i = 1; i < timestamps.length; i++) gaps.push(timestamps[i]! - timestamps[i - 1]!);
  gaps.sort((a, b) => a - b);
  return gaps[Math.min(gaps.length - 1, Math.ceil(gaps.length * 0.95) - 1)]!;
}
