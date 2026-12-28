import { describe, expect, it } from "vitest";

import { progressSteps, siteUpdateComment } from "@/modules/tasks/progress-steps";

describe("progressSteps", () => {
  it("offers now, two steps on, and done", () => {
    expect(progressSteps(0)).toEqual([0, 10, 20, 100]);
    expect(progressSteps(45)).toEqual([40, 50, 60, 100]);
    expect(progressSteps(70)).toEqual([70, 80, 90, 100]);
    expect(progressSteps(100)).toEqual([70, 80, 90, 100]);
  });
});

describe("siteUpdateComment", () => {
  it("joins what was said and is empty when nothing was", () => {
    expect(siteUpdateComment("Weather", " Rain Saturday ", 2)).toBe(
      "Held up by weather. Rain Saturday Added 2 photos."
    );
    expect(siteUpdateComment("Nothing", "  ", 0)).toBe("");
  });
});
