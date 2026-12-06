import { describe, expect, it } from "vitest";

import { progressLinePoints, type ProgressLineRow } from "@/modules/schedule/gantt-progress-line";

const row = (over: Partial<ProgressLineRow>): ProgressLineRow => ({
  span: { start: 0, end: 9 },
  progress: 0,
  summary: false,
  closed: false,
  ...over,
});

describe("progress line", () => {
  // 10 px a day; status date = day 4 (line at x 50); rows 20 px.
  const opts = { asOf: 4, x: (d: number) => d * 10, px: 10, rowH: 20 };

  it("bends to each task's progress along its bar", () => {
    const pts = progressLinePoints([row({ progress: 20 }), row({ progress: 80 })], { ...opts, from: 0, to: 2 });
    // 20% of a 100 px bar = 20 (behind); 80% = 80 (ahead).
    expect(pts).toBe("50,0 20,10 50,20 50,20 80,30 50,40");
  });

  it("keeps straight past finished, summary and not-yet-due rows", () => {
    const pts = progressLinePoints(
      [row({ progress: 100 }), row({ summary: true }), row({ span: { start: 6, end: 9 } }), row({ closed: true }), row({ span: null })],
      { ...opts, from: 0, to: 5 }
    );
    expect(pts.split(" ").every((p) => p.startsWith("50,"))).toBe(true);
  });

  it("draws only the rows asked for", () => {
    const pts = progressLinePoints([row({}), row({ progress: 50 })], { ...opts, from: 1, to: 2 });
    expect(pts).toBe("50,20 50,30 50,40");
  });
});
