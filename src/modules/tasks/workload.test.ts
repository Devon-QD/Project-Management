import { describe, expect, it } from "vitest";

import type { WorkCalendar } from "@/lib/working-days";
import {
  UNASSIGNED_PERSON_ID,
  aggregateWorkload,
  buildWorkloadPeriods,
  loadBand,
  periodCapacityHours,
  shiftWorkloadAnchor,
  startOfIsoWeek,
  taskDailyLoad,
  taskEffortHours,
} from "@/modules/tasks/workload";

const MON_FRI: WorkCalendar = {
  weekdays: [false, true, true, true, true, true, false],
  exceptions: [],
};

describe("taskEffortHours", () => {
  it("uses estimate_hours when set", () => {
    const r = taskEffortHours(
      {
        estimate_hours: 20,
        start_date: "2026-03-02",
        end_date: "2026-03-06",
      },
      8,
      MON_FRI
    );
    expect(r).toEqual({ hours: 20, source: "estimate" });
  });

  it("falls back to working days × hours_per_day", () => {
    // Mon–Fri = 5 days × 8h
    const r = taskEffortHours(
      {
        estimate_hours: null,
        start_date: "2026-03-02",
        end_date: "2026-03-06",
      },
      8,
      MON_FRI
    );
    expect(r).toEqual({ hours: 40, source: "duration_fallback" });
  });

  it("returns none for undated tasks", () => {
    expect(
      taskEffortHours(
        { estimate_hours: 10, start_date: null, end_date: null },
        8,
        MON_FRI
      )
    ).toEqual({ hours: 0, source: "none" });
  });
});

describe("taskDailyLoad", () => {
  it("spreads estimate evenly across working days", () => {
    const slices = taskDailyLoad(
      {
        id: "t1",
        title: "Pour",
        assignee_id: "u1",
        start_date: "2026-03-02",
        end_date: "2026-03-06",
        estimate_hours: 10,
      },
      8,
      MON_FRI
    );
    expect(slices).toHaveLength(5);
    expect(slices.every((s) => s.hours === 2)).toBe(true);
    expect(slices[0]?.date).toBe("2026-03-02");
    expect(slices[4]?.date).toBe("2026-03-06");
  });

  it("skips weekends when spreading", () => {
    const slices = taskDailyLoad(
      {
        id: "t1",
        title: "Span weekend",
        assignee_id: "u1",
        start_date: "2026-03-06", // Fri
        end_date: "2026-03-09", // Mon
        estimate_hours: 16,
      },
      8,
      MON_FRI
    );
    expect(slices.map((s) => s.date)).toEqual(["2026-03-06", "2026-03-09"]);
    expect(slices.every((s) => s.hours === 8)).toBe(true);
  });

  it("ignores cancelled tasks", () => {
    expect(
      taskDailyLoad(
        {
          id: "t1",
          title: "X",
          assignee_id: "u1",
          start_date: "2026-03-02",
          end_date: "2026-03-03",
          estimate_hours: 8,
          status: "cancelled",
        },
        8,
        MON_FRI
      )
    ).toEqual([]);
  });
});

describe("loadBand", () => {
  it("bands by 70 / 100 thresholds", () => {
    expect(loadBand(0, 40)).toBe("empty");
    expect(loadBand(20, 40)).toBe("under"); // 50%
    expect(loadBand(28, 40)).toBe("ok"); // 70%
    expect(loadBand(40, 40)).toBe("ok");
    expect(loadBand(41, 40)).toBe("over");
    expect(loadBand(5, null)).toBe("uncapped");
  });
});

describe("buildWorkloadPeriods", () => {
  it("builds ISO weeks from Monday", () => {
    const periods = buildWorkloadPeriods({
      anchor: "2026-03-04", // Wed
      grain: "week",
      count: 2,
    });
    expect(startOfIsoWeek("2026-03-04")).toBe("2026-03-02");
    expect(periods[0]).toMatchObject({
      start: "2026-03-02",
      end: "2026-03-08",
    });
    expect(periods[1]?.start).toBe("2026-03-09");
  });

  it("builds months and quarters", () => {
    const months = buildWorkloadPeriods({
      anchor: "2026-03-15",
      grain: "month",
      count: 2,
    });
    expect(months.map((p) => p.id)).toEqual(["2026-03", "2026-04"]);
    const quarters = buildWorkloadPeriods({
      anchor: "2026-03-15",
      grain: "quarter",
      count: 2,
    });
    expect(quarters.map((p) => p.id)).toEqual(["2026-Q1", "2026-Q2"]);
    expect(quarters[0]).toMatchObject({
      start: "2026-01-01",
      end: "2026-03-31",
    });
  });
});

describe("shiftWorkloadAnchor", () => {
  it("shifts by grain", () => {
    expect(shiftWorkloadAnchor("2026-03-02", "week", 1)).toBe("2026-03-09");
    expect(shiftWorkloadAnchor("2026-03-01", "month", -1)).toBe("2026-02-01");
    expect(shiftWorkloadAnchor("2026-04-01", "quarter", 1)).toBe("2026-07-01");
  });
});

describe("periodCapacityHours", () => {
  it("scales weekly capacity by working days / 5", () => {
    // One Mon–Fri week → 40h
    const cap = periodCapacityHours(
      40,
      { id: "w", label: "w", start: "2026-03-02", end: "2026-03-08" },
      MON_FRI
    );
    expect(cap).toBe(40);
  });
});

describe("aggregateWorkload", () => {
  it("sums assignee load into week cells and lists contributing tasks", () => {
    const periods = buildWorkloadPeriods({
      anchor: "2026-03-02",
      grain: "week",
      count: 2,
    });
    const matrix = aggregateWorkload({
      tasks: [
        {
          id: "a",
          title: "Formwork",
          assignee_id: "u1",
          start_date: "2026-03-02",
          end_date: "2026-03-06",
          estimate_hours: 20,
        },
        {
          id: "b",
          title: "Pour",
          assignee_id: "u1",
          start_date: "2026-03-04",
          end_date: "2026-03-10",
          estimate_hours: 10,
        },
        {
          id: "c",
          title: "Open",
          assignee_id: null,
          start_date: "2026-03-02",
          end_date: "2026-03-03",
          estimate_hours: 8,
        },
      ],
      people: [
        { id: "u1", name: "Asha", weekly_capacity_hours: 40 },
        { id: UNASSIGNED_PERSON_ID, name: "Unassigned", weekly_capacity_hours: null },
      ],
      periods,
      hoursPerDayFor: () => 8,
      calendarFor: () => MON_FRI,
      capacityCalendar: MON_FRI,
    });

    const week1 = matrix.byKey.get(`u1::${periods[0]!.id}`)!;
    // a: 20h over 5 days = 4h/day × 5 days in W1 = 20
    // b: 10h over Fri+Mon (2 working days Mar 4–10 Mon-Fri: 4,5,6,9,10 = 5 days)
    //    Mar 4–8 in W1 = Wed Thu Fri = 3/5 → 6h
    expect(week1.loadHours).toBe(26);
    expect(week1.capacityHours).toBe(40);
    expect(week1.pct).toBe(65);
    expect(week1.band).toBe("under");
    expect(week1.tasks.map((t) => t.taskId).sort()).toEqual(["a", "b"]);

    const open = matrix.byKey.get(`${UNASSIGNED_PERSON_ID}::${periods[0]!.id}`)!;
    expect(open.loadHours).toBe(8);
    expect(open.capacityHours).toBeNull();
    expect(open.band).toBe("uncapped");
  });

  it("uses duration fallback when estimate is null", () => {
    const periods = buildWorkloadPeriods({
      anchor: "2026-03-02",
      grain: "week",
      count: 1,
    });
    const matrix = aggregateWorkload({
      tasks: [
        {
          id: "d",
          title: "No estimate",
          assignee_id: "u1",
          start_date: "2026-03-02",
          end_date: "2026-03-03",
          estimate_hours: null,
        },
      ],
      people: [{ id: "u1", name: "Asha", weekly_capacity_hours: 40 }],
      periods,
      hoursPerDayFor: () => 8,
      calendarFor: () => MON_FRI,
      capacityCalendar: MON_FRI,
    });
    const cell = matrix.byKey.get(`u1::${periods[0]!.id}`)!;
    // 2 working days × 8h
    expect(cell.loadHours).toBe(16);
  });
});
