import { describe, expect, it } from "vitest";

import {
  loadPercent,
  mondayOf,
  orgResourceOverallocation,
  resourceOverallocation,
  resourcePeaks,
  weeklyLoad,
} from "@/lib/schedule/overallocation";

describe("resourceOverallocation", () => {
  it("flags days where assignment units exceed max_units", () => {
    const result = resourceOverallocation({
      tasks: [
        { id: "a", start_date: "2026-02-02", end_date: "2026-02-06" },
        { id: "b", start_date: "2026-02-04", end_date: "2026-02-10" },
      ],
      resources: [{ id: "r1", name: "Crew", type: "work", max_units: 1 }],
      assignments: [
        { task_id: "a", resource_id: "r1", units: 1 },
        { task_id: "b", resource_id: "r1", units: 1 },
      ],
    });
    expect(
      result.over.some((c) => c.date === "2026-02-04" && c.units === 2)
    ).toBe(true);
    expect(result.over.every((c) => c.units > c.maxUnits)).toBe(true);
  });

  it("sums the same user across projects without moving dates", () => {
    const result = orgResourceOverallocation({
      tasks: [
        { id: "a", start_date: "2026-03-02", end_date: "2026-03-06" },
        { id: "b", start_date: "2026-03-04", end_date: "2026-03-08" },
      ],
      resources: [
        { id: "r-a", name: "Asha (site)", type: "work", max_units: 1, user_id: "u-asha" },
        { id: "r-b", name: "Asha (jetty)", type: "work", max_units: 1, user_id: "u-asha" },
      ],
      assignments: [
        { task_id: "a", resource_id: "r-a", units: 1 },
        { task_id: "b", resource_id: "r-b", units: 1 },
      ],
    });
    const hit = result.over.find((c) => c.date === "2026-03-04");
    expect(hit?.units).toBe(2);
    expect(hit?.maxUnits).toBe(1);
    expect(hit?.resourceId).toBe("user:u-asha");
  });

  it("does not merge unnamed crews by name", () => {
    const result = orgResourceOverallocation({
      tasks: [
        { id: "a", start_date: "2026-03-02", end_date: "2026-03-02" },
        { id: "b", start_date: "2026-03-02", end_date: "2026-03-02" },
      ],
      resources: [
        { id: "crew-a", name: "Crew", type: "work", max_units: 1 },
        { id: "crew-b", name: "Crew", type: "work", max_units: 1 },
      ],
      assignments: [
        { task_id: "a", resource_id: "crew-a", units: 1 },
        { task_id: "b", resource_id: "crew-b", units: 1 },
      ],
    });
    expect(result.over).toEqual([]);
    expect(result.cells).toHaveLength(2);
  });

  // 2027-01-08 is a Friday; 2027-01-09/10 the weekend.
  const weekendTasks = [
    { id: "a", start_date: "2027-01-08", end_date: "2027-01-11", project_id: "p" },
    { id: "b", start_date: "2027-01-09", end_date: "2027-01-10", project_id: "p" },
  ];
  const sixDay = { weekdays: [false, true, true, true, true, true, true], exceptions: [] };
  const monToThu = { weekdays: [false, true, true, true, true, false, false], exceptions: [] };

  it("counts working days only: weekend work is not a clash", () => {
    const result = resourceOverallocation({
      tasks: weekendTasks,
      resources: [{ id: "r1", name: "Crew", type: "work", max_units: 1 }],
      assignments: [
        { task_id: "a", resource_id: "r1", units: 1 },
        { task_id: "b", resource_id: "r1", units: 1 },
      ],
    });
    expect(result.cells.map((c) => c.date)).toEqual(["2027-01-08", "2027-01-11"]);
    expect(result.over).toEqual([]);
  });

  it("a six-day crew's own calendar counts Saturday", () => {
    const result = resourceOverallocation({
      tasks: weekendTasks,
      resources: [{ id: "r1", name: "Crew", type: "work", max_units: 1, calendar_id: "six" }],
      assignments: [
        { task_id: "a", resource_id: "r1", units: 1 },
        { task_id: "b", resource_id: "r1", units: 1 },
      ],
      calendars: { byId: (id) => (id === "six" ? sixDay : null), projectDefault: () => null },
    });
    expect(result.over.map((c) => c.date)).toEqual(["2027-01-09"]);
  });

  it("with task and resource calendars, both must be working", () => {
    const result = resourceOverallocation({
      tasks: [{ id: "a", start_date: "2027-01-04", end_date: "2027-01-09", calendar_id: "4d" }],
      resources: [{ id: "r1", name: "Crew", type: "work", calendar_id: "six" }],
      assignments: [{ task_id: "a", resource_id: "r1", units: 1 }],
      calendars: {
        byId: (id) => (id === "six" ? sixDay : id === "4d" ? monToThu : null),
        projectDefault: () => null,
      },
    });
    expect(result.cells.map((c) => c.date)).toEqual([
      "2027-01-04",
      "2027-01-05",
      "2027-01-06",
      "2027-01-07",
    ]);
  });

  it("skips holidays on the project calendar", () => {
    const result = resourceOverallocation({
      tasks: [{ id: "a", start_date: "2027-01-04", end_date: "2027-01-06", project_id: "p" }],
      resources: [{ id: "r1", name: "Crew", type: "work" }],
      assignments: [{ task_id: "a", resource_id: "r1", units: 1 }],
      calendars: {
        byId: () => null,
        projectDefault: (t) =>
          t.project_id === "p"
            ? {
                weekdays: [false, true, true, true, true, true, false],
                exceptions: [{ date: "2027-01-05", working: false }],
              }
            : null,
      },
    });
    expect(result.cells.map((c) => c.date)).toEqual(["2027-01-04", "2027-01-06"]);
  });

  it("keeps each project's resource calendar when the same person is folded", () => {
    const result = orgResourceOverallocation({
      tasks: [
        { id: "a", start_date: "2027-01-09", end_date: "2027-01-09" },
        { id: "b", start_date: "2027-01-09", end_date: "2027-01-09" },
      ],
      resources: [
        { id: "r-a", name: "Asha", type: "work", user_id: "u-asha", calendar_id: "six" },
        { id: "r-b", name: "Asha", type: "work", user_id: "u-asha" },
      ],
      assignments: [
        { task_id: "a", resource_id: "r-a", units: 1 },
        { task_id: "b", resource_id: "r-b", units: 1 },
      ],
      calendars: { byId: (id) => (id === "six" ? sixDay : null), projectDefault: () => null },
    });
    // Saturday counts on the six-day row only: 100%, not a clash.
    expect(result.cells).toMatchObject([{ date: "2027-01-09", units: 1, resourceId: "user:u-asha" }]);
    expect(result.over).toEqual([]);
  });

  it("ignores material resources", () => {
    const result = resourceOverallocation({
      tasks: [{ id: "a", start_date: "2026-02-02", end_date: "2026-02-06" }],
      resources: [{ id: "r1", name: "Cement", type: "material", max_units: 1 }],
      assignments: [{ task_id: "a", resource_id: "r1", units: 4 }],
    });
    expect(result.over).toEqual([]);
  });
});

describe("load summaries", () => {
  const result = resourceOverallocation({
    tasks: [
      { id: "a", start_date: "2027-01-04", end_date: "2027-01-08" },
      { id: "b", start_date: "2027-01-06", end_date: "2027-01-06" },
      { id: "c", start_date: "2027-01-06", end_date: "2027-01-06" },
      { id: "d", start_date: "2027-01-11", end_date: "2027-01-11" },
    ],
    resources: [
      { id: "r1", name: "Concrete crew", type: "work", max_units: 1 },
      { id: "r2", name: "Crane", type: "work", max_units: 1 },
    ],
    assignments: [
      { task_id: "a", resource_id: "r1", units: 1 },
      { task_id: "b", resource_id: "r1", units: 1 },
      { task_id: "c", resource_id: "r1", units: 1 },
      { task_id: "d", resource_id: "r2", units: 0.5 },
    ],
  });

  it("reports the real peak (300%), worst first, with over-days", () => {
    const peaks = resourcePeaks(result);
    expect(peaks[0]).toMatchObject({ resourceId: "r1", peak: 3, overDays: 1 });
    expect(loadPercent(peaks[0]!.peak)).toBe("300%");
    expect(peaks[1]).toMatchObject({ resourceId: "r2", peak: 0.5, overDays: 0 });
  });

  it("buckets by Monday week and keeps the worst day", () => {
    const w = weeklyLoad(result).get("r1")!;
    expect([...w.keys()]).toEqual([mondayOf(Date.parse("2027-01-06") / 86_400_000)]);
    expect(w.values().next().value).toMatchObject({ peak: 3, overDays: 1, units: 3 });
    // 2027-01-04 is a Monday.
    expect(mondayOf(Date.parse("2027-01-10") / 86_400_000)).toBe(Date.parse("2027-01-04") / 86_400_000);
  });

  it("maps each resource to the tasks it works on", () => {
    expect(result.resourceTasks).toEqual({ r1: ["a", "b", "c"], r2: ["d"] });
  });
});
