import { describe, expect, it } from "vitest";

import { makeFixture } from "@/lib/perf/fixtures";
import { frameP95, scheduleStats, selectPerformanceProfile } from "@/lib/perf/profile";

describe("selectPerformanceProfile", () => {
  it("renders a small project whole", () => {
    const p = selectPerformanceProfile({ tasks: 120, links: 150, assignments: 200, timelineDays: 200 });
    expect(p).toMatchObject({
      tier: "standard",
      rows: { mode: "all", overscan: 0 },
      links: "all",
      timeline: "dom",
      cpm: "full",
      liveRefresh: "full",
    });
  });

  it("chooses virtual rows, visible links, summaries and increments for Orion", () => {
    const fx = makeFixture({ tasks: 5000 });
    const stats = scheduleStats({ tasks: fx.tasks, assignments: fx.assignments.length });
    expect(stats.tasks).toBe(5000);
    expect(stats.links).toBe(fx.counts.links);
    expect(stats.timelineDays).toBeGreaterThan(365 * 28);
    const p = selectPerformanceProfile(stats, { visibleRows: 24 });
    expect(p).toMatchObject({
      tier: "enterprise",
      rows: { mode: "virtual", overscan: 36 },
      links: "visible",
      timeline: "canvas",
      resourceLoad: "summary",
      heatmapDetail: "month",
      cpm: "incremental",
      liveRefresh: "delta",
    });
    expect(p.reasons.join(" ")).toMatch(/every link still counts/);
  });

  it("adapts to a struggling device without hiding anything", () => {
    const fast = selectPerformanceProfile({ tasks: 700, links: 900, assignments: 400, timelineDays: 400 });
    const slow = selectPerformanceProfile(
      { tasks: 700, links: 900, assignments: 400, timelineDays: 400 },
      { frameP95Ms: 48, deviceMemoryGb: 2, visibleRows: 20 }
    );
    expect(fast.links).toBe("all");
    expect(slow.links).toBe("visible");
    expect(slow.timeline).toBe("canvas");
    expect(slow.rows.overscan).toBeLessThan(fast.rows.overscan || 99);
    // Profiles never carry a "hide" or "disable" switch.
    for (const p of [fast, slow]) expect(JSON.stringify(p)).not.toMatch(/hide|disable|off/i);
  });

  it("treats link density on its own", () => {
    const p = selectPerformanceProfile({ tasks: 400, links: 1400, assignments: 0, timelineDays: 300 });
    expect(p.links).toBe("visible");
  });
});

describe("frameP95", () => {
  it("reads the slow tail of frame times", () => {
    const ts = Array.from({ length: 101 }, (_, i) => i * 16.7 + (i % 20 === 0 ? 30 : 0));
    expect(frameP95(ts.slice(0, 5))).toBeNull();
    expect(frameP95(ts)).toBeGreaterThan(16.7);
  });
});
