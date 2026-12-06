import { describe, expect, it } from "vitest";

import {
  GANTT_DEFAULT_VIEWPORT_W,
  GANTT_ROW_H,
  horizontalWindow,
  inHorizontalWindow,
  scrollTopForIndex,
  virtualWindow,
} from "@/modules/schedule/gantt-virtual";

describe("virtualWindow", () => {
  it("renders a short overscan slice of 371 rows", () => {
    const w = virtualWindow({
      scrollTop: 0,
      viewportHeight: 720,
      rowCount: 371,
      rowHeight: GANTT_ROW_H,
      overscan: 12,
    });
    expect(w.total).toBe(371);
    expect(w.start).toBe(0);
    expect(w.rendered).toBeLessThan(50);
    expect(w.rendered).toBeGreaterThan(20);
    expect(w.padTop).toBe(0);
    expect(w.padBottom).toBe((371 - w.end) * GANTT_ROW_H);
    expect(w.padTop + w.rendered * GANTT_ROW_H + w.padBottom).toBe(
      371 * GANTT_ROW_H
    );
  });

  it("windows the middle of a long list", () => {
    const w = virtualWindow({
      scrollTop: 180 * GANTT_ROW_H,
      viewportHeight: 360,
      rowCount: 371,
      overscan: 8,
    });
    expect(w.start).toBe(172);
    expect(w.end).toBeLessThan(371);
    expect(w.rendered).toBeLessThan(30);
    expect(w.padTop).toBe(172 * GANTT_ROW_H);
  });

  it("clamps to the last rows", () => {
    const w = virtualWindow({
      scrollTop: 400 * GANTT_ROW_H,
      viewportHeight: 200,
      rowCount: 371,
      overscan: 4,
    });
    expect(w.end).toBe(371);
    expect(w.padBottom).toBe(0);
    expect(w.start).toBeGreaterThan(340);
  });

  it("handles empty", () => {
    expect(
      virtualWindow({ scrollTop: 0, viewportHeight: 400, rowCount: 0 })
    ).toEqual({
      start: 0,
      end: 0,
      padTop: 0,
      padBottom: 0,
      rendered: 0,
      total: 0,
    });
  });
});

describe("scrollTopForIndex", () => {
  it("keeps the row in the upper third", () => {
    expect(scrollTopForIndex(10, 300, 36)).toBe(10 * 36 - 100);
    expect(scrollTopForIndex(0, 300, 36)).toBe(0);
  });
});

describe("horizontalWindow", () => {
  it("covers the screen plus at least a screen either side, in steps", () => {
    const w = horizontalWindow(10_000, 1200);
    expect(w.from).toBeLessThanOrEqual(10_000 - 1200);
    expect(w.to).toBeGreaterThanOrEqual(10_000 + 1200 + 1200);
    expect(w.from % 256).toBe(0);
    expect(w.to % 256).toBe(0);
    // A small scroll keeps the same window (no re-render).
    expect(horizontalWindow(10_040, 1200)).toEqual(w);
  });

  it("starts at 0 and pads narrow panes to 800 px", () => {
    const w = horizontalWindow(0, 300);
    expect(w.from).toBe(0);
    expect(w.to).toBeGreaterThanOrEqual(300 + 800);
    expect(horizontalWindow(-50, 0).from).toBe(0);
  });

  it("draws far fewer columns of a 29-year day-zoom plan", () => {
    const pxPerDay = 24;
    const days = 29 * 365;
    const w = horizontalWindow(0, GANTT_DEFAULT_VIEWPORT_W);
    let shown = 0;
    for (let d = 0; d < days; d++) if (inHorizontalWindow(w, d * pxPerDay, pxPerDay)) shown++;
    expect(shown).toBeLessThan(250);
    expect(shown).toBeGreaterThanOrEqual(Math.ceil((GANTT_DEFAULT_VIEWPORT_W * 2) / pxPerDay));
  });

  it("counts spans that only touch the window", () => {
    const w = { from: 512, to: 1024 };
    expect(inHorizontalWindow(w, 0, 512)).toBe(true);
    expect(inHorizontalWindow(w, 1024, 30)).toBe(true);
    expect(inHorizontalWindow(w, 0, 511)).toBe(false);
    expect(inHorizontalWindow(w, 1025, 30)).toBe(false);
    expect(inHorizontalWindow(w, 0, 5000)).toBe(true);
  });
});
