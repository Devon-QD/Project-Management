import { describe, expect, it } from "vitest";

import {
  applyQtyProgress,
  effectiveProgress,
  progressFromQty,
} from "@/modules/tasks/qty-progress";

describe("quantity progress", () => {
  it("computes % from measured / planned, not a free slider", () => {
    expect(progressFromQty(10, 4)).toBe(40);
    expect(progressFromQty(8, 8)).toBe(100);
    expect(progressFromQty(0, 4)).toBeNull();
    expect(
      effectiveProgress({
        progress: 12,
        status: "in_progress",
        qty_planned: 50,
        qty_measured: 10,
      })
    ).toBe(20);
  });

  it("slider writes measured when planned qty exists", () => {
    const next = applyQtyProgress(
      { progress: 20, qty_planned: 50, qty_measured: 10 },
      { progress: 40 }
    );
    expect(next.progress).toBe(40);
    expect(next.qty_measured).toBe(20);
  });
});
