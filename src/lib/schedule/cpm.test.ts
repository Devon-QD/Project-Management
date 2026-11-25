import { describe, expect, it } from "vitest";

import { computeCpm } from "@/lib/schedule/cpm";

describe("computeCpm", () => {
  it("marks critical path on a simple chain", () => {
    const result = computeCpm([
      { id: "a", duration_days: 5, depends_on: [] },
      { id: "b", duration_days: 3, depends_on: ["a"] },
      { id: "c", duration_days: 2, depends_on: ["b"] },
    ]);
    expect(result.every((r) => r.critical)).toBe(true);
    expect(result.find((r) => r.id === "c")?.ef).toBe(10);
  });

  it("gives slack to parallel branch", () => {
    const result = computeCpm([
      { id: "a", duration_days: 5, depends_on: [] },
      { id: "b", duration_days: 2, depends_on: ["a"] },
      { id: "c", duration_days: 10, depends_on: ["a"] },
      { id: "d", duration_days: 1, depends_on: ["b", "c"] },
    ]);
    const b = result.find((r) => r.id === "b")!;
    const c = result.find((r) => r.id === "c")!;
    expect(b.slack).toBeGreaterThan(0);
    expect(c.critical).toBe(true);
  });
});
