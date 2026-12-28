import { describe, expect, it } from "vitest";

import {
  isOverCell,
  loadPercent,
  overtimeCapReason,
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

  it("never counts work nobody has been given as over-allocated", () => {
    const input = {
      tasks: ["a", "b"].map((id) => ({ id, start_date: "2027-02-01", end_date: "2027-02-03" })),
      resources: [{ id: "none", name: "Unassigned", type: "work", msp_uid: -65535, max_units: 1 }],
      assignments: ["a", "b"].map((task_id) => ({ task_id, resource_id: "none", units: 1 })),
    };
    expect(resourceOverallocation(input).cells).toEqual([]);
    expect(orgResourceOverallocation(input).cells).toEqual([]);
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

describe("planned overtime and the weekly overtime cap", () => {
  // Mon 1 – Fri 5 Mar 2027: 40 h, 10 of them overtime, at 100%.
  const tasks = [{ id: "pour", start_date: "2027-03-01", end_date: "2027-03-05" }];
  const assignment = { task_id: "pour", resource_id: "crew", units: 1, work_hours: 40, overtime_hours: 10 };

  it("does not count overtime against max units", () => {
    const result = resourceOverallocation({
      tasks,
      resources: [{ id: "crew", name: "Crew", type: "work", max_units: 1 }],
      assignments: [assignment],
    });
    expect(result.cells).toHaveLength(5);
    expect(result.cells.every((c) => c.hours === 6 && c.overtime === 2)).toBe(true);
    expect(result.cells.every((c) => c.units === 0.75)).toBe(true);
    expect(result.over).toEqual([]);
    expect(result.overtimeWeeks).toBeUndefined();
  });

  it("flags the overtime days of a week over the resource's cap, with the reason", () => {
    const result = resourceOverallocation({
      tasks,
      resources: [{ id: "crew", name: "Crew", type: "work", max_units: 1, max_overtime_week: 8 }],
      assignments: [assignment],
    });
    expect(result.over).toHaveLength(5);
    expect(result.over[0]!.overtimeCap).toBe("Overtime cap 8 h/week: 10 h planned");
    expect(result.overtimeWeeks).toEqual([
      {
        resourceId: "crew",
        resourceName: "Crew",
        week: "2027-03-01",
        hours: 10,
        cap: 8,
        over: true,
        reason: "Overtime cap 8 h/week: 10 h planned",
      },
    ]);
    const peak = resourcePeaks(result)[0]!;
    expect(peak.overDays).toBe(5);
    expect(peak.overtimeCap).toBe("Overtime cap 8 h/week: 10 h planned");
    expect([...weeklyLoad(result).get("crew")!.values()][0]!.overtimeCap).toBe(peak.overtimeCap);
  });

  it("counts every task's overtime in the week, and leaves weeks within the cap alone", () => {
    const within = resourceOverallocation({
      tasks,
      resources: [{ id: "crew", name: "Crew", type: "work", max_overtime_week: 10 }],
      assignments: [assignment],
    });
    expect(within.over).toEqual([]);
    expect(within.overtimeWeeks?.[0]).toMatchObject({ hours: 10, cap: 10, over: false });

    const two = resourceOverallocation({
      tasks: [...tasks, { id: "strip", start_date: "2027-03-04", end_date: "2027-03-08" }],
      resources: [{ id: "crew", name: "Crew", type: "work", max_units: 3, max_overtime_week: 10 }],
      assignments: [
        assignment,
        { task_id: "strip", resource_id: "crew", units: 1, work_hours: 24, overtime_hours: 3 },
      ],
    });
    // Strip puts 1 h a day on Thu 4 and Fri 5 (this week) and Mon 8 (next week).
    expect(two.overtimeWeeks?.map((w) => [w.week, w.hours, w.over])).toEqual([
      ["2027-03-01", 12, true],
      ["2027-03-08", 1, false],
    ]);
    expect(two.over.map((c) => c.date)).toEqual(["2027-03-01", "2027-03-02", "2027-03-03", "2027-03-04", "2027-03-05"]);
  });

  it("caps one person across projects at the strictest cap", () => {
    const result = orgResourceOverallocation({
      tasks,
      resources: [
        { id: "r-a", name: "Asha", type: "work", user_id: "u", max_overtime_week: 12 },
        { id: "r-b", name: "Asha", type: "work", user_id: "u", max_overtime_week: 6 },
      ],
      assignments: [{ ...assignment, resource_id: "r-a" }],
    });
    expect(result.overtimeWeeks?.[0]).toMatchObject({ cap: 6, over: true });
  });

  it("says the cap in plain words", () => {
    expect(overtimeCapReason(10)).toBe("Overtime cap 10 h/week");
    expect(overtimeCapReason(7.5, 9.25)).toBe("Overtime cap 7.5 h/week: 9.3 h planned");
    expect(isOverCell({ units: 1, maxUnits: 1 })).toBe(false);
    expect(isOverCell({ units: 1, maxUnits: 1, overtimeCap: "Overtime cap 10 h/week" })).toBe(true);
  });
});
