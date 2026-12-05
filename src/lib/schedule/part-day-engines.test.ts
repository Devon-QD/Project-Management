/**
 * Release I (1.25): part-day dates through the engines and the Gantt model.
 * Whole-day behaviour is pinned by day-only-regression.test.ts; these cover
 * what the times add.
 */
import { describe, expect, it } from "vitest";

import { resourceOverallocation } from "@/lib/schedule/overallocation";
import { plannedPctAt, isoDay } from "@/lib/schedule/progress";
import { spreadAssignment } from "@/lib/schedule/timephased";
import { buildScale, offShiftBands, isoToDay, timelineRange } from "@/modules/schedule/gantt-model";
import { linkLabel as ganttLinkLabel } from "@/modules/schedule/gantt-links";
import { linkLabel as activityLinkLabel } from "@/modules/tasks/activity";
import { formatLink } from "@/modules/tasks/dependencies";
import { lagWords, withSuccessorLink } from "@/modules/tasks/successors";
import type { Task } from "@/modules/tasks/store";

const crew = { id: "crew", name: "Crew", type: "work", max_units: 1 };

describe("over-allocation sums the hours of a day (1.25)", () => {
  const morning = { id: "a", start_date: "2027-03-01", end_date: "2027-03-01", end_time: "12:00" };
  const afternoon = { id: "b", start_date: "2027-03-01", end_date: "2027-03-01", start_time: "13:00" };

  it("two 4 h jobs on one day are a full day, not over-allocated", () => {
    const res = resourceOverallocation({
      tasks: [morning, afternoon],
      resources: [crew],
      assignments: [
        { task_id: "a", resource_id: "crew", units: 1 },
        { task_id: "b", resource_id: "crew", units: 1 },
      ],
    });
    expect(res.over).toEqual([]);
    const cell = res.cells.find((c) => c.date === "2027-03-01")!;
    expect(cell.units).toBeCloseTo(1, 6);
    expect(cell.hours).toBeCloseTo(8, 6);
  });

  it("the same two jobs without times are two full days on one day", () => {
    const res = resourceOverallocation({
      tasks: [
        { id: "a", start_date: "2027-03-01", end_date: "2027-03-01" },
        { id: "b", start_date: "2027-03-01", end_date: "2027-03-01" },
      ],
      resources: [crew],
      assignments: [
        { task_id: "a", resource_id: "crew", units: 1 },
        { task_id: "b", resource_id: "crew", units: 1 },
      ],
    });
    expect(res.over.map((c) => c.date)).toEqual(["2027-03-01"]);
  });
});

describe("timephased first and last days (1.25)", () => {
  it("a task from Mon 13:00 to Tue 12:00 works 4 h each day", () => {
    const spread = spreadAssignment(
      { units: 1, work_hours: null },
      { start: "2027-03-01", finish: "2027-03-02", start_time: "13:00", end_time: "12:00" },
      { hoursPerDay: 8 }
    );
    expect(spread.days.map((d) => [d.date, d.hours])).toEqual([
      ["2027-03-01", 4],
      ["2027-03-02", 4],
    ]);
  });
});

describe("planned % complete with times (1.25)", () => {
  const t = (over: Partial<Task>): Task =>
    ({
      id: "t",
      title: "T",
      status: "todo",
      progress: 0,
      parent_id: null,
      deleted_at: null,
      start_date: "2027-03-01",
      end_date: "2027-03-01",
      ...over,
    }) as Task;

  it("is unchanged without times or a status time", () => {
    const day = isoDay("2027-03-01");
    expect(plannedPctAt([t({})], day)).toBe(100);
    expect(plannedPctAt([t({ end_date: "2027-03-02" })], day)).toBe(50);
  });

  it("counts a task with times from its start time, at the status time", () => {
    const task = t({ start_time: "12:00", end_time: "16:00" });
    const day = isoDay("2027-03-01");
    expect(plannedPctAt([task], day, undefined, "10:00")).toBe(0);
    expect(plannedPctAt([task], day, undefined, "14:00")).toBeCloseTo(50, 6);
    expect(plannedPctAt([task], day)).toBe(100);
  });
});

describe("Gantt Hours zoom (1.25)", () => {
  const mon = isoToDay("2027-03-01");

  it("has days on top and hours below, off-shift hours shaded", () => {
    const range = { start: mon, end: mon };
    const scale = buildScale(range, "hours", mon, null);
    expect(scale.top.map((c) => c.label)).toEqual(["Mon 1 Mar"]);
    expect(scale.bottom).toHaveLength(24);
    const worked = scale.bottom.filter((c) => !c.weekend).map((c) => c.label);
    // Project's standard day: 08:00–12:00 and 13:00–17:00.
    expect(worked).toEqual(["08", "09", "10", "11", "13", "14", "15", "16"]);
  });

  it("shades before the day, the lunch break and after the day", () => {
    const bands = offShiftBands({ start: mon, end: mon }, null).map((b) => [
      Math.round((b.start - mon) * 24 * 60),
      Math.round(b.days * 24 * 60),
    ]);
    expect(bands).toEqual([
      [0, 480],
      [720, 60],
      [1020, 420],
    ]);
  });

  it("pads the timeline by a day and shows at least a week", () => {
    const r = timelineRange([{ start: mon, end: mon }], mon, "hours");
    expect(r.start).toBe(mon - 1);
    expect(r.end - r.start + 1).toBe(7);
  });
});

describe("hour lags in words (1.25)", () => {
  const hourLink = {
    depends_on_task_id: "a",
    type: "FS" as const,
    lag_days: 1,
    lag_unit: "h" as const,
    lag_hours: 4,
  };

  it("shows hours wherever a lag is written", () => {
    expect(formatLink(hourLink)).toBe("FS+4h");
    expect(formatLink({ depends_on_task_id: "a", type: "SS", lag_days: -2 })).toBe("SS-2d");
    expect(ganttLinkLabel("FS", 1, 4)).toBe("FS +4h");
    expect(ganttLinkLabel("FS", 2)).toBe("FS +2d");
    expect(activityLinkLabel("FF", 1, 4.5)).toBe("FF+4.5h");
    expect(lagWords(1, 4)).toBe("lag 4h");
    expect(lagWords(-1, -2)).toBe("lead 2h");
  });

  it("keeps other links' hours when a successor link is edited", () => {
    const succ = {
      dependencies: [
        hourLink,
        { depends_on_task_id: "b", type: "FS" as const, lag_days: 0 },
      ],
    };
    const rows = withSuccessorLink(succ, "b", { type: "SS", lag_days: 0, lag_unit: "h", lag_hours: 2 });
    expect(rows).toEqual([
      { depends_on_task_id: "a", type: "FS", lag_days: 1, lag_unit: "h", lag_hours: 4 },
      { depends_on_task_id: "b", type: "SS", lag_days: 0, lag_unit: "h", lag_hours: 2 },
    ]);
  });
});
