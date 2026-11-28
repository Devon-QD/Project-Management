import { describe, expect, it } from "vitest";

import {
  orgResourceOverallocation,
  resourceOverallocation,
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

  it("ignores material resources", () => {
    const result = resourceOverallocation({
      tasks: [{ id: "a", start_date: "2026-02-02", end_date: "2026-02-06" }],
      resources: [{ id: "r1", name: "Cement", type: "material", max_units: 1 }],
      assignments: [{ task_id: "a", resource_id: "r1", units: 4 }],
    });
    expect(result.over).toEqual([]);
  });
});
