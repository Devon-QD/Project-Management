import { describe, expect, it } from "vitest";

import {
  GANTT_DENSITY_ROW_H,
  HVIRT_MIN_WIDTH,
  MAX_PX_PER_DAY,
  MIN_PX_PER_DAY,
  anchoredScrollLeft,
  barMetrics,
  bucketedRowWindow,
  clampPxPerDay,
  fitPxPerDay,
  ganttDetail,
  inPxWindow,
  isGanttDensity,
  pxWindowFor,
  scaleZoomForPx,
  scrollLeftFor,
} from "@/modules/schedule/gantt-viewport";
import { horizontalWindow } from "@/modules/schedule/gantt-virtual";

describe("gantt viewport: rows", () => {
  it("keeps the 1.24 bar position at the comfortable row height", () => {
    expect(GANTT_DENSITY_ROW_H.comfortable).toBe(36);
    expect(barMetrics(36)).toEqual({ top: 7, height: 20 });
  });

  it("centres a shorter bar in compact and dense rows", () => {
    for (const h of [GANTT_DENSITY_ROW_H.compact, GANTT_DENSITY_ROW_H.dense]) {
      const m = barMetrics(h);
      expect(m.height).toBeLessThan(20);
      expect(m.top).toBeGreaterThanOrEqual(0);
      expect(m.top * 2 + m.height).toBeLessThanOrEqual(h);
    }
    expect(isGanttDensity("dense")).toBe(true);
    expect(isGanttDensity("huge")).toBe(false);
  });

  it("draws the viewport plus overscan, in bucket steps", () => {
    const w = bucketedRowWindow({ scrollTop: 0, viewportHeight: 720, rowCount: 25_000, rowHeight: 36 });
    expect(w.start).toBe(0);
    expect(w.end).toBeGreaterThanOrEqual(20 + 12);
    expect(w.end).toBeLessThan(80);
    const mid = bucketedRowWindow({ scrollTop: 36 * 10_000, viewportHeight: 720, rowCount: 25_000, rowHeight: 36 });
    expect(mid.start).toBeLessThanOrEqual(10_000 - 12);
    expect(mid.end).toBeGreaterThanOrEqual(10_020 + 12);
    expect(mid.end - mid.start).toBeLessThan(80);
  });

  it("does not move the window for a small scroll inside a bucket", () => {
    const a = bucketedRowWindow({ scrollTop: 36 * 1000, viewportHeight: 700, rowCount: 5000, rowHeight: 36 });
    const b = bucketedRowWindow({ scrollTop: 36 * 1000 + 30, viewportHeight: 700, rowCount: 5000, rowHeight: 36 });
    expect(b).toEqual(a);
  });

  it("clamps to the rows there are", () => {
    expect(bucketedRowWindow({ scrollTop: 0, viewportHeight: 500, rowCount: 0, rowHeight: 36 })).toEqual({
      start: 0,
      end: 0,
    });
    const end = bucketedRowWindow({ scrollTop: 36 * 4990, viewportHeight: 720, rowCount: 5000, rowHeight: 36 });
    expect(end.end).toBe(5000);
  });
});

describe("gantt viewport: bars and links sideways", () => {
  it("draws every bar on a narrow timeline", () => {
    const w = pxWindowFor(horizontalWindow(0, 1200), HVIRT_MIN_WIDTH);
    expect(w.on).toBe(false);
    expect(inPxWindow(w, -1e9, 1e9)).toBe(true);
  });

  it("follows the columns' window on a wide timeline", () => {
    const cols = horizontalWindow(50_000, 1200);
    const w = pxWindowFor(cols, 362_000);
    expect(w.on).toBe(true);
    expect(w.from).toBe(cols.from);
    expect(w.to).toBe(cols.to);
    expect(w.from).toBeLessThanOrEqual(50_000 - 1200);
    expect(w.to).toBeGreaterThanOrEqual(50_000 + 2400);
    expect(inPxWindow(w, 0, 100)).toBe(false);
    expect(inPxWindow(w, 50_100, 50_200)).toBe(true);
  });
});

describe("gantt viewport: semantic zoom", () => {
  it("names header units from the px per day, matching the presets", () => {
    expect(scaleZoomForPx(34)).toBe("day");
    expect(scaleZoomForPx(14)).toBe("week");
    expect(scaleZoomForPx(4.5)).toBe("month");
    expect(scaleZoomForPx(1.6)).toBe("quarter");
    expect(scaleZoomForPx(0.1)).toBe("quarter");
  });

  it("drops text before shapes, never dates", () => {
    expect(ganttDetail(34, 36)).toBe("full");
    expect(ganttDetail(4.5, 36)).toBe("reduced");
    expect(ganttDetail(0.5, 36)).toBe("minimal");
    expect(ganttDetail(34, 22)).toBe("minimal");
  });

  it("fits a span, clamped to the zoom range", () => {
    // 29 years (Orion) into 1600 px.
    const px = fitPxPerDay(10_650, 1600);
    expect(px).toBeGreaterThanOrEqual(MIN_PX_PER_DAY);
    expect(px * 10_650).toBeLessThanOrEqual(1600);
    expect(fitPxPerDay(1, 1600)).toBe(MAX_PX_PER_DAY);
    expect(clampPxPerDay(Number.NaN)).toBe(MIN_PX_PER_DAY);
    expect(scrollLeftFor(1000, 1000, 0.1)).toBe(900);
    expect(scrollLeftFor(10, 1000, 0.1)).toBe(0);
  });

  it("keeps the anchored day under the pointer after a zoom", () => {
    const rangeStart = 1000;
    const before = { px: 14, scrollLeft: 7000 };
    const pointer = 300;
    const anchorDay = rangeStart + (before.scrollLeft + pointer) / before.px;
    const nextPx = 34;
    const left = anchoredScrollLeft({ anchorDay, anchorOffset: pointer, rangeStart, px: nextPx });
    const dayUnderPointer = rangeStart + (left + pointer) / nextPx;
    expect(Math.abs(dayUnderPointer - anchorDay)).toBeLessThan(0.05);
  });
});
