import { describe, expect, it } from "vitest";

import {
  costLoad,
  costThrough,
  materialQuantity,
  rateInForce,
  rollUp,
  rollUpTaskCosts,
  weekStart,
  type CostAssignment,
  type CostRate,
  type CostResource,
  type CostTask,
} from "@/lib/schedule/cost-loading";
import { assignmentDays } from "@/lib/schedule/timephased";
import { isWorkingDay, type WorkCalendar } from "@/lib/working-days";

/** Mon 2 Mar → Fri 13 Mar 2026: ten working days. */
const TWO_WEEKS: CostTask = {
  id: "pour",
  start_date: "2026-03-02",
  end_date: "2026-03-13",
};

const crew = (over: Partial<CostResource> = {}): CostResource => ({
  id: "crew",
  type: "work",
  standard_rate: 100,
  ...over,
});

const on = (task: string, resource: string, units = 1, work_hours?: number | null): CostAssignment => ({
  task_id: task,
  resource_id: resource,
  units,
  work_hours,
});

const dayCost = (r: ReturnType<typeof costLoad>, date: string) =>
  r.byDay.find((d) => d.date === date)?.cost ?? 0;

describe("rateInForce", () => {
  const rows = [
    { effective_from: "2026-03-09", standard_rate: 120 },
    { effective_from: null, standard_rate: 100 },
    { effective_from: "2026-06-01", standard_rate: 130 },
  ];

  it("picks the latest row dated on or before the day", () => {
    expect(rateInForce(rows, "2026-03-06")?.standard_rate).toBe(100);
    expect(rateInForce(rows, "2026-03-09")?.standard_rate).toBe(120);
    expect(rateInForce(rows, "2026-05-31")?.standard_rate).toBe(120);
    expect(rateInForce(rows, "2026-06-01")?.standard_rate).toBe(130);
  });

  it("uses the latest row when there is no day, and the earliest before every dated row", () => {
    expect(rateInForce(rows, null)?.standard_rate).toBe(130);
    const dated = [{ effective_from: "2026-03-09", standard_rate: 120 }];
    expect(rateInForce(dated, "2026-01-01")?.standard_rate).toBe(120);
    expect(rateInForce([], "2026-01-01")).toBeNull();
  });
});

describe("costLoad: people and crews", () => {
  it("costs hours × rate on each working day (duration × hours/day × units when hours are empty)", () => {
    const r = costLoad({ tasks: [TWO_WEEKS], resources: [crew()], assignments: [on("pour", "crew")] });
    // 10 days × 8 h × TT$100.
    expect(r.total).toBe(8000);
    expect(r.byTask.pour).toBe(8000);
    expect(r.byDay).toHaveLength(10);
    expect(dayCost(r, "2026-03-07")).toBe(0); // Saturday
    expect(r.byAssignment[0]).toMatchObject({ hours: 80, cost: 8000, quantity: null });
  });

  it("applies a rate change mid-task from its date", () => {
    const rates: CostRate[] = [
      { resource_id: "crew", effective_from: null, standard_rate: 100 },
      { resource_id: "crew", effective_from: "2026-03-09", standard_rate: 120 },
    ];
    const r = costLoad({ tasks: [TWO_WEEKS], resources: [crew()], assignments: [on("pour", "crew")], rates });
    // Week 1: 40 h × 100; week 2: 40 h × 120.
    expect(r.total).toBe(8800);
    expect(dayCost(r, "2026-03-06")).toBe(800);
    expect(dayCost(r, "2026-03-09")).toBe(960);
    expect(r.byWeek).toEqual([
      { week: "2026-03-02", cost: 4000 },
      { week: "2026-03-09", cost: 4800 },
    ]);
  });

  it("spreads stored hours evenly, at each day's rate", () => {
    const rates: CostRate[] = [
      { resource_id: "crew", effective_from: null, standard_rate: 100 },
      { resource_id: "crew", effective_from: "2026-03-09", standard_rate: 120 },
    ];
    // 60 h over 10 days = 6 h a day.
    const r = costLoad({
      tasks: [TWO_WEEKS],
      resources: [crew()],
      assignments: [on("pour", "crew", 1, 60)],
      rates,
    });
    expect(r.total).toBe(30 * 100 + 30 * 120);
  });

  it("uses the rate table over the resource's standard rate, and the standard rate when there is no table", () => {
    const withTable = costLoad({
      tasks: [TWO_WEEKS],
      resources: [crew({ standard_rate: 999 })],
      assignments: [on("pour", "crew", 0.5)],
      rates: [{ resource_id: "crew", effective_from: null, standard_rate: 50 }],
    });
    // 10 days × 8 h × 50% × TT$50.
    expect(withTable.total).toBe(2000);
    const noRate = costLoad({
      tasks: [TWO_WEEKS],
      resources: [crew({ standard_rate: null })],
      assignments: [on("pour", "crew")],
    });
    expect(noRate.total).toBe(0);
    expect(noRate.byAssignment[0]).toMatchObject({ hours: 80, cost: 0 });
  });

  it("follows the task's calendar and hours per day", () => {
    const sixDay: WorkCalendar = {
      weekdays: [false, true, true, true, true, true, true],
      exceptions: [{ date: "2026-03-04", working: false }],
    };
    const r = costLoad({
      tasks: [TWO_WEEKS],
      resources: [crew()],
      assignments: [on("pour", "crew")],
      calendarFor: () => ({ calendar: sixDay, hoursPerDay: 10 }),
    });
    // 11 Mon–Sat days less the 4 Mar exception = 10 days × 10 h × 100.
    expect(r.byDay).toHaveLength(10);
    expect(r.total).toBe(10_000);
    expect(dayCost(r, "2026-03-07")).toBe(1000);
    expect(dayCost(r, "2026-03-04")).toBe(0);
  });

  it("skips public holidays on the default calendar", () => {
    const xmas: CostTask = { id: "x", start_date: "2026-12-24", end_date: "2026-12-28" };
    const r = costLoad({ tasks: [xmas], resources: [crew()], assignments: [on("x", "crew")] });
    // 24 Dec (Thu) and 28 Dec (Mon); 25–26 Dec are holidays, 27 Dec is Sunday.
    expect(r.byDay.map((d) => d.date)).toEqual(["2026-12-24", "2026-12-28"]);
    expect(r.total).toBe(1600);
  });
});

describe("costLoad: cost per use", () => {
  it("charges once per assignment on the first working day", () => {
    const weekendStart: CostTask = { id: "t", start_date: "2026-03-07", end_date: "2026-03-10" };
    const r = costLoad({
      tasks: [weekendStart],
      resources: [crew({ standard_rate: 0, cost_per_use: 250 })],
      assignments: [on("t", "crew")],
    });
    expect(r.total).toBe(250);
    // Sat 7 and Sun 8 are not working days; Monday 9 is the first.
    expect(r.byDay).toEqual([{ date: "2026-03-09", cost: 250 }]);
  });

  it("adds to hours × rate, and stands alone for cost resources", () => {
    const permit: CostResource = { id: "permit", type: "cost", cost_per_use: 1500, cost_code_id: "cc-fees" };
    const r = costLoad({
      tasks: [TWO_WEEKS],
      resources: [crew({ cost_per_use: 250 }), permit],
      assignments: [on("pour", "crew"), on("pour", "permit")],
    });
    expect(r.total).toBe(8000 + 250 + 1500);
    expect(dayCost(r, "2026-03-02")).toBe(800 + 250 + 1500);
    expect(r.byCostCode["cc-fees"]).toBe(1500);
    expect(r.byAssignment.find((a) => a.resource_id === "permit")).toMatchObject({
      cost: 1500,
      hours: null,
    });
  });
});

describe("costLoad: materials", () => {
  it("costs units × unit cost, spread over the working days", () => {
    const concrete: CostResource = { id: "concrete", type: "material", standard_rate: 300 };
    const week: CostTask = { id: "slab", start_date: "2026-03-02", end_date: "2026-03-06" };
    const r = costLoad({ tasks: [week], resources: [concrete], assignments: [on("slab", "concrete", 50)] });
    // 50 m³ × TT$300; 10 m³ a day.
    expect(r.total).toBe(15_000);
    expect(r.byDay.every((d) => d.cost === 3000)).toBe(true);
    expect(r.byAssignment[0]).toMatchObject({ quantity: 50, hours: null, cost: 15_000 });
  });

  it("prices each day's quantity at that day's rate", () => {
    const concrete: CostResource = { id: "concrete", type: "material", standard_rate: 300 };
    const week: CostTask = { id: "slab", start_date: "2026-03-02", end_date: "2026-03-06" };
    const r = costLoad({
      tasks: [week],
      resources: [concrete],
      assignments: [on("slab", "concrete", 50)],
      rates: [
        { resource_id: "concrete", effective_from: null, standard_rate: 300 },
        { resource_id: "concrete", effective_from: "2026-03-05", standard_rate: 330 },
      ],
    });
    expect(r.total).toBe(30 * 300 + 20 * 330);
  });

  // Orion audit (2026-12-06): Microsoft Project files give a material used at
  // a rate its Units (0.25 an hour) and its total in Work (6 over 24 hours).
  // Project prices the Work; costing the Units understated Orion's material
  // cost by TT$17.4M (TT$0.40M instead of TT$17.79M).
  it("prices a material's work (its quantity) when the file gave one", () => {
    const batch: CostResource = { id: "batch", type: "material", standard_rate: 821 };
    const task: CostTask = { id: "survey", start_date: "2026-03-02", end_date: "2026-03-04" };
    const r = costLoad({ tasks: [task], resources: [batch], assignments: [on("survey", "batch", 0.25, 6)] });
    expect(r.total).toBe(6 * 821);
    expect(r.byAssignment[0]).toMatchObject({ quantity: 6, hours: null, cost: 4926 });
    // Spread evenly over the three working days.
    expect(r.byDay.map((d) => d.cost)).toEqual([1642, 1642, 1642]);
  });

  it("keeps units as the quantity when no work is stored (made here, P6)", () => {
    const concrete: CostResource = { id: "concrete", type: "material", standard_rate: 300 };
    const week: CostTask = { id: "slab", start_date: "2026-03-02", end_date: "2026-03-06" };
    for (const work of [null, undefined, 0]) {
      const r = costLoad({ tasks: [week], resources: [concrete], assignments: [on("slab", "concrete", 50, work)] });
      expect(r.total).toBe(15_000);
    }
    expect(materialQuantity({ units: 50, work_hours: null })).toBe(50);
    expect(materialQuantity({ units: 0.25, work_hours: 6 })).toBe(6);
    expect(materialQuantity({ units: -1, work_hours: null })).toBe(0);
  });

  it("leaves work resources' and cost resources' costing as it was", () => {
    const crew: CostResource = { id: "crew", type: "work", standard_rate: 100 };
    const hire: CostResource = { id: "hire", type: "cost", standard_rate: 10 };
    const week: CostTask = { id: "slab", start_date: "2026-03-02", end_date: "2026-03-06" };
    const r = costLoad({
      tasks: [week],
      resources: [crew, hire],
      assignments: [on("slab", "crew", 1, 40), on("slab", "hire", 3, 99)],
    });
    expect(r.byAssignment.map((a) => a.cost)).toEqual([4000, 30]);
  });
});

describe("costLoad: roll-ups", () => {
  const tasks: CostTask[] = [
    { id: "a", start_date: "2026-03-02", end_date: "2026-03-06", cost_code_id: "cc-civil" },
    { id: "b", start_date: "2026-03-09", end_date: "2026-03-13", cost_code_id: "cc-civil" },
    { id: "c", start_date: "2026-03-09", end_date: "2026-03-09" },
  ];
  const resources: CostResource[] = [
    { id: "labour", type: "work", standard_rate: 50 }, // no code: falls back to the task's
    { id: "steel", type: "material", standard_rate: 10, cost_code_id: "cc-steel" },
  ];
  const assignments = [on("a", "labour"), on("b", "steel", 100), on("c", "labour")];

  it("rolls up by cost code: the resource's code, else the task's, else uncoded", () => {
    const r = costLoad({ tasks, resources, assignments });
    expect(r.byCostCode).toEqual({ "cc-civil": 2000, "cc-steel": 1000 });
    expect(r.uncoded).toBe(400);
    expect(r.total).toBe(3400);
    expect(r.byAssignment.map((a) => a.cost_code_id)).toEqual(["cc-civil", "cc-steel", null]);
  });

  it("rolls up by task and by week, and totals agree", () => {
    const r = costLoad({ tasks, resources, assignments });
    expect(r.byTask).toEqual({ a: 2000, b: 1000, c: 400 });
    expect(r.byWeek).toEqual([
      { week: "2026-03-02", cost: 2000 },
      { week: "2026-03-09", cost: 1400 },
    ]);
    const sum = (xs: number[]) => xs.reduce((n, x) => n + x, 0);
    expect(sum(r.byWeek.map((w) => w.cost))).toBe(r.total);
    expect(sum(Object.values(r.byCostCode)) + r.uncoded).toBe(r.total);
    expect(costThrough(r, "2026-03-06")).toBe(2000);
    expect(costThrough(r, "2026-03-09")).toBe(2000 + 200 + 400);
  });

  it("rolls subtask costs up to summaries", () => {
    const tree = [
      { id: "root", parent_id: null },
      { id: "phase", parent_id: "root" },
      { id: "a", parent_id: "phase" },
      { id: "b", parent_id: "phase" },
      { id: "c", parent_id: "root" },
    ];
    expect(rollUpTaskCosts(tree, { a: 2000, b: 1000, c: 400 })).toEqual({
      root: 3400,
      phase: 3000,
      a: 2000,
      b: 1000,
      c: 400,
    });
  });
});

describe("costLoad: the task's own cost", () => {
  it("counts it only when the resources give no cost, and never on summaries", () => {
    const tasks: CostTask[] = [
      { id: "sum", start_date: "2026-03-02", end_date: "2026-03-13", cost_amount: 99_999 },
      { id: "fixed", parent_id: "sum", start_date: "2026-03-02", end_date: "2026-03-06", cost_amount: 5000, cost_code_id: "cc-x" },
      { id: "loaded", parent_id: "sum", start_date: "2026-03-09", end_date: "2026-03-13", cost_amount: 7777 },
    ];
    const r = costLoad({ tasks, resources: [crew()], assignments: [on("loaded", "crew")] });
    expect(r.byTask).toEqual({ fixed: 5000, loaded: 4000 });
    expect(dayCost(r, "2026-03-02")).toBe(1000);
    expect(r.byCostCode).toEqual({ "cc-x": 5000 });
  });
});

describe("costLoad: tasks with no dates", () => {
  it("counts them in the totals at today's rate, outside the time phasing", () => {
    const rates: CostRate[] = [
      { resource_id: "crew", effective_from: null, standard_rate: 100 },
      { resource_id: "crew", effective_from: "2026-06-01", standard_rate: 200 },
    ];
    const undated: CostTask = { id: "u", start_date: null, end_date: null };
    const r = costLoad({
      tasks: [undated],
      resources: [crew()],
      assignments: [on("u", "crew", 1, 10)],
      rates,
      today: "2026-03-01",
    });
    expect(r.total).toBe(1000);
    expect(r.undated).toBe(1000);
    expect(r.byDay).toEqual([]);
    expect(r.byWeek).toEqual([]);
  });

  it("skips assignments to unknown tasks or resources", () => {
    const r = costLoad({ tasks: [TWO_WEEKS], resources: [crew()], assignments: [on("gone", "crew"), on("pour", "gone")] });
    expect(r.total).toBe(0);
    expect(r.byAssignment).toEqual([]);
  });
});

describe("helpers", () => {
  it("weekStart is the Monday", () => {
    expect(weekStart("2026-03-02")).toBe("2026-03-02");
    expect(weekStart("2026-03-08")).toBe("2026-03-02"); // Sunday
    expect(weekStart("2026-03-09")).toBe("2026-03-09");
    expect(weekStart("2026-01-01")).toBe("2025-12-29"); // across a year end
  });

  it("cost days fall back to calendar days, then the start", () => {
    const never: WorkCalendar = { weekdays: [false, false, false, false, false, false, false], exceptions: [] };
    const days = (start: string, finish: string, cal: WorkCalendar | null) =>
      assignmentDays({ start, finish }, (d) => isWorkingDay(d, cal)).working;
    expect(days("2026-03-07", "2026-03-08", never)).toEqual(["2026-03-07", "2026-03-08"]);
    expect(days("2026-03-07", "2026-03-01", null)).toEqual(["2026-03-07"]);
  });

  it("rollUp groups days by any key", () => {
    expect(
      rollUp(
        [
          { date: "2026-01-30", cost: 1 },
          { date: "2026-02-02", cost: 2 },
          { date: "2026-02-03", cost: 3 },
        ],
        (d) => d.slice(0, 7)
      )
    ).toEqual([
      { key: "2026-01", cost: 1 },
      { key: "2026-02", cost: 5 },
    ]);
  });
});

describe("costLoad: planned overtime", () => {
  // 80 h over the two weeks, 16 of them overtime.
  const ot = (over: Partial<CostAssignment> = {}): CostAssignment => ({ ...on("pour", "crew", 1, 80), overtime_hours: 16, ...over });

  it("costs overtime at the overtime rate in force, regular hours at the standard rate", () => {
    const rates: CostRate[] = [{ resource_id: "crew", effective_from: null, standard_rate: 100, overtime_rate: 160 }];
    const r = costLoad({ tasks: [TWO_WEEKS], resources: [crew()], assignments: [ot()], rates });
    // 64 × 100 + 16 × 160.
    expect(r.total).toBe(8960);
    expect(r.byAssignment[0]).toMatchObject({ hours: 80, cost: 8960 });
    // Each day: 6.4 h × 100 + 1.6 h × 160.
    expect(dayCost(r, "2026-03-02")).toBe(896);
  });

  it("falls back to 1.5 × the standard rate when there is no overtime rate, as timesheets do", () => {
    const r = costLoad({ tasks: [TWO_WEEKS], resources: [crew()], assignments: [ot()] });
    expect(r.total).toBe(64 * 100 + 16 * 150);
  });

  it("follows a rate change: each day's overtime at the rates in force that day", () => {
    const rates: CostRate[] = [
      { resource_id: "crew", effective_from: null, standard_rate: 100, overtime_rate: 160 },
      { resource_id: "crew", effective_from: "2026-03-09", standard_rate: 120, overtime_rate: null },
    ];
    const r = costLoad({ tasks: [TWO_WEEKS], resources: [crew()], assignments: [ot()], rates });
    // Week 1: 32 h × 100 + 8 h × 160; week 2: 32 h × 120 + 8 h × 180 (1.5 × 120).
    expect(r.total).toBe(3200 + 1280 + 3840 + 1440);
    expect(r.byWeek.map((w) => w.cost)).toEqual([4480, 5280]);
  });

  it("keeps the hours: overtime is part of the work, not extra", () => {
    const plain = costLoad({ tasks: [TWO_WEEKS], resources: [crew()], assignments: [on("pour", "crew", 1, 80)] });
    const withOt = costLoad({ tasks: [TWO_WEEKS], resources: [crew()], assignments: [ot()] });
    expect(withOt.byAssignment[0]!.hours).toBe(plain.byAssignment[0]!.hours);
    expect(withOt.total - plain.total).toBe(16 * 50);
  });
});
