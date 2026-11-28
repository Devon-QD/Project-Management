import { describe, expect, it } from "vitest";

import {
  GANTT_ROW_H,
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
