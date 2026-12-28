import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createNavNudge, NAV_NUDGE_FOR_MS, NAV_NUDGE_MS } from "@/components/layout/nav-nudge";

describe("createNavNudge", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("updates the page until the page change lands", () => {
    const tick = vi.fn();
    const nudge = createNavNudge(tick);
    vi.advanceTimersByTime(5_000);
    expect(tick).not.toHaveBeenCalled();
    nudge.start();
    vi.advanceTimersByTime(NAV_NUDGE_MS * 3);
    expect(tick).toHaveBeenCalledTimes(3);
    nudge.stop();
    vi.advanceTimersByTime(5_000);
    expect(tick).toHaveBeenCalledTimes(3);
  });

  it("keeps one timer when a second click follows, and stops by itself", () => {
    const tick = vi.fn();
    const nudge = createNavNudge(tick);
    nudge.start();
    nudge.start();
    vi.advanceTimersByTime(NAV_NUDGE_FOR_MS * 2);
    expect(tick).toHaveBeenCalledTimes(NAV_NUDGE_FOR_MS / NAV_NUDGE_MS);
    expect(vi.getTimerCount()).toBe(0);
  });
});
