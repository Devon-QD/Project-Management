/**
 * Gantt viewport (1.25.0): what part of a big chart to draw.
 *
 * Pure, so the screen Gantt, the second-screen studio and the tests share
 * one set of rules. The chart is a grid of rows (vertical) by days
 * (horizontal). Only rows and days near the viewport are drawn; the rest
 * is empty space of the right size, so scrolling and scrollbars behave as
 * if everything were there. Scheduling never reads any of this: it only
 * decides what to draw, never what the dates are.
 *
 * Both windows are bucketed: they only change when the scroll position
 * crosses a bucket edge, so most scroll frames change nothing and React
 * has nothing to do.
 */
import type { GanttZoom } from "@/modules/schedule/gantt-model";

// ---------------------------------------------------------------------------
// Row density

/** Row heights the studio offers. Comfortable is the Gantt's original 36 px. */
export const GANTT_DENSITY_ROW_H = {
  comfortable: 36,
  compact: 28,
  dense: 22,
} as const;
export type GanttDensity = keyof typeof GANTT_DENSITY_ROW_H;
export const GANTT_DENSITIES = Object.keys(GANTT_DENSITY_ROW_H) as GanttDensity[];

export function isGanttDensity(v: unknown): v is GanttDensity {
  return typeof v === "string" && v in GANTT_DENSITY_ROW_H;
}

/** Where a task bar sits in its row: 7 / 20 at 36 px, as before 1.25. */
export function barMetrics(rowH: number): { top: number; height: number } {
  if (rowH >= 36) return { top: 7, height: 20 };
  const height = Math.max(10, Math.round(rowH * 0.6));
  return { top: Math.floor((rowH - height) / 2), height };
}

// ---------------------------------------------------------------------------
// Vertical window (rows)

export type RowWindow = {
  /** First row drawn. */
  start: number;
  /** One past the last row drawn. */
  end: number;
};

/** Rows per bucket: the window moves in steps of this many rows. */
export const ROW_BUCKET = 8;
export const ROW_OVERSCAN = 12;

/**
 * Rows to draw for a scroll position, in bucket steps. Always covers the
 * viewport plus `overscan` rows each side; moves only when the viewport
 * crosses a bucket edge.
 */
export function bucketedRowWindow(input: {
  scrollTop: number;
  viewportHeight: number;
  rowCount: number;
  rowHeight: number;
  bucket?: number;
  overscan?: number;
}): RowWindow {
  const total = Math.max(0, Math.floor(input.rowCount));
  const rowH = input.rowHeight;
  if (!total || rowH <= 0) return { start: 0, end: 0 };
  const bucket = Math.max(1, Math.floor(input.bucket ?? ROW_BUCKET));
  const overscan = Math.max(0, Math.floor(input.overscan ?? ROW_OVERSCAN));
  const top = Math.max(0, input.scrollTop);
  const vh = Math.max(1, input.viewportHeight);
  const first = Math.floor(top / rowH);
  const last = Math.floor((top + vh) / rowH);
  const start = Math.max(0, Math.floor(first / bucket) * bucket - overscan);
  const end = Math.min(total, Math.ceil((last + 1) / bucket) * bucket + overscan);
  return { start: Math.min(start, end), end };
}

// ---------------------------------------------------------------------------
// Horizontal window (days)

/**
 * Timelines narrower than this draw every header cell, day shade and bar,
 * as before 1.25 (a small plan is cheap, and every mark stays in the page
 * for printing and tests). Wider ones are windowed.
 */
export const HVIRT_MIN_WIDTH = 12_000;

export type PxWindow = {
  /** Windowing is on (the timeline is wide). */
  on: boolean;
  /** Left edge drawn, in timeline px. */
  from: number;
  /** Right edge drawn, in timeline px. */
  to: number;
};

export const FULL_PX_WINDOW: PxWindow = Object.freeze({
  on: false,
  from: 0,
  to: Number.POSITIVE_INFINITY,
}) as PxWindow;

/**
 * Bars and links to draw sideways: the timeline columns' window
 * (gantt-virtual.ts `horizontalWindow`, 1.30.1), but only once the timeline
 * is wide. A narrow timeline draws every bar, so a bar is always there to
 * drag, find or read.
 */
export function pxWindowFor(
  win: { from: number; to: number },
  timelineWidth: number,
  minWidth = HVIRT_MIN_WIDTH
): PxWindow {
  if (timelineWidth <= minWidth) return FULL_PX_WINDOW;
  return { on: true, from: Math.max(0, win.from), to: Math.max(win.from, win.to) };
}

/** Does [left, right] (timeline px) touch the window? */
export function inPxWindow(w: PxWindow, left: number, right: number) {
  if (!w.on) return true;
  return right >= w.from && left <= w.to;
}

// ---------------------------------------------------------------------------
// Semantic zoom: time scale and graphical detail follow the px per day.

/** Px per day the studio's zoom allows (a 30-year plan fits; a day is wide). */
export const MIN_PX_PER_DAY = 0.08;
export const MAX_PX_PER_DAY = 96;

export function clampPxPerDay(px: number) {
  if (!Number.isFinite(px)) return MIN_PX_PER_DAY;
  return Math.min(MAX_PX_PER_DAY, Math.max(MIN_PX_PER_DAY, px));
}

/**
 * Header units for a px per day: days once a day is wide enough to label,
 * then weeks, months, quarters (presets: day 34, week 14, month 4.5,
 * quarter 1.6).
 */
export function scaleZoomForPx(px: number): GanttZoom {
  if (px >= 20) return "day";
  if (px >= 6) return "week";
  if (px >= 2.6) return "month";
  return "quarter";
}

/**
 * How much to draw on each bar and link (adaptive graphical detail):
 * - full: everything (labels, % in bars, edge handles, link labels and halos);
 * - reduced: no text inside bars or on links, no halos;
 * - minimal: bars and links only, labels on summaries and milestones.
 * Dates, links and the critical path are the same at every level.
 */
export type GanttDetail = "full" | "reduced" | "minimal";

export function ganttDetail(px: number, rowH: number): GanttDetail {
  if (px < 1.2 || rowH < 24) return "minimal";
  if (px < 6 || rowH < 32) return "reduced";
  return "full";
}

// ---------------------------------------------------------------------------
// Fit and navigate

/** Px per day that fits `days` into `viewportWidth`, with a margin each side. */
export function fitPxPerDay(days: number, viewportWidth: number, margin = 0.06) {
  const usable = Math.max(80, viewportWidth * (1 - 2 * margin));
  return clampPxPerDay(usable / Math.max(1, days));
}

/** Scroll offset that puts timeline px `left` a margin in from the edge. */
export function scrollLeftFor(left: number, viewportWidth: number, margin = 0.06) {
  return Math.max(0, Math.round(left - viewportWidth * margin));
}

/**
 * Zoom about an anchor: the scroll offset that keeps the day under the
 * pointer (`anchorDay` at `anchorOffset` px from the pane's left edge) in
 * place after the zoom.
 */
export function anchoredScrollLeft(input: {
  anchorDay: number;
  anchorOffset: number;
  rangeStart: number;
  px: number;
}) {
  return Math.max(0, Math.round((input.anchorDay - input.rangeStart) * input.px - input.anchorOffset));
}
