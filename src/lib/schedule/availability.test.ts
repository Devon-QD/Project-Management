import { describe, expect, it } from "vitest";

import {
  describeAvailability,
  mergeAvailability,
  overlappingPeriods,
  parseAvailability,
  rateTableOf,
  unitsByDay,
  unitsOn,
} from "@/lib/schedule/availability";
import { costLoad, type CostAssignment, type CostRate, type CostTask } from "@/lib/schedule/cost-loading";
import { levelResources, type LevelResource } from "@/lib/schedule/leveling";
import { foldOrgResources, resourceOverallocation, resourcePeaks } from "@/lib/schedule/overallocation";
import { intervalOverallocation } from "@/lib/schedule/load-intervals";

const dayOf = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);

describe("availability periods (1.40)", () => {
  it("reads periods forgivingly, in date order", () => {
    expect(
      parseAvailability([
        { from: "2027-04-01", to: null, units: 2 },
        { from: null, to: "2027-02-28", units: 1 },
        { from: "2027-03-31", to: "2027-03-01", units: "1.5" },
        { from: "x", to: null, units: -1 },
        "junk",
      ])
    ).toEqual([
      { from: null, to: "2027-02-28", units: 1 },
      { from: "2027-03-01", to: "2027-03-31", units: 1.5 },
      { from: "2027-04-01", to: null, units: 2 },
    ]);
    expect(parseAvailability(null)).toEqual([]);
    expect(overlappingPeriods(parseAvailability([{ from: "2027-03-01", to: "2027-03-31", units: 1 }, { from: "2027-03-31", to: null, units: 1 }]))).toEqual([1, 2]);
    expect(overlappingPeriods(parseAvailability([{ from: null, to: "2027-03-01", units: 1 }, { from: "2027-03-02", to: null, units: 1 }]))).toBeNull();
  });

  it("gives Max units with no periods, the period's units inside one, and none outside", () => {
    const crane = { max_units: 1, availability: parseAvailability([{ from: "2027-03-01", to: "2027-05-31", units: 1 }]) };
    expect(unitsOn({ max_units: 3 }, "2027-01-01")).toBe(3);
    expect(unitsOn({ max_units: null }, "2027-01-01")).toBe(1);
    expect(unitsOn(crane, "2027-02-26")).toBe(0);
    expect(unitsOn(crane, "2027-03-01")).toBe(1);
    expect(unitsOn(crane, "2027-05-31")).toBe(1);
    expect(unitsOn(crane, "2027-06-01")).toBe(0);
    const by = unitsByDay([crane], dayOf);
    expect(by.constant).toBeNull();
    expect(by.at(dayOf("2027-03-15"))).toBe(1);
    expect(by.at(dayOf("2027-06-15"))).toBe(0);
    expect(unitsByDay([{ max_units: 2 }], dayOf)).toMatchObject({ constant: 2 });
    expect(describeAvailability(crane.availability)).toBe("100% from 1 Mar 2027 to 31 May 2027");
  });

  it("one person on two projects has the most either gives them each day", () => {
    const a = { max_units: 1, availability: parseAvailability([{ from: "2027-03-01", to: null, units: 0.5 }]) };
    const b = { max_units: 1, availability: parseAvailability([{ from: null, to: "2027-03-10", units: 1 }]) };
    const merged = mergeAvailability([a, b])!;
    for (const d of ["2027-02-01", "2027-03-01", "2027-03-10", "2027-03-11", "2028-01-01"]) {
      expect(unitsOn({ availability: merged }, d), d).toBe(Math.max(unitsOn(a, d), unitsOn(b, d)));
    }
    expect(mergeAvailability([{ max_units: 2 }, { max_units: 1 }])).toBeNull();
    const folded = foldOrgResources([
      { id: "r1", name: "Ann", user_id: "u1", max_units: 1, availability: a.availability },
      { id: "r2", name: "Ann", user_id: "u1", max_units: 1 },
    ]).resources[0]!;
    expect(unitsOn(folded, "2027-02-01")).toBe(1);
    expect(unitsOn(folded, "2027-04-01")).toBe(1);
  });

  it("knows Project's five rate tables", () => {
    expect(rateTableOf("C")).toBe("C");
    expect(rateTableOf("F")).toBe("A");
    expect(rateTableOf(null)).toBe("A");
  });
});

// March 2027: Monday the 1st, 8th, 15th.
describe("over-allocation and levelling read units per day (1.40)", () => {
  const gang = {
    id: "gang",
    name: "Steel gang",
    type: "work",
    max_units: 1,
    // Two crews until the 7th, then six.
    availability: parseAvailability([
      { from: null, to: "2027-03-07", units: 2 },
      { from: "2027-03-08", to: null, units: 6 },
    ]),
  };
  const input = {
    tasks: [{ id: "fix", start_date: "2027-03-01", end_date: "2027-03-12" }],
    resources: [gang],
    assignments: [{ task_id: "fix", resource_id: "gang", units: 4 }],
  };

  it("over the first week, within the second", () => {
    const day = resourceOverallocation(input);
    expect(day.over.map((c) => c.date)).toEqual(["2027-03-01", "2027-03-02", "2027-03-03", "2027-03-04", "2027-03-05"]);
    expect(day.over[0]!.maxUnits).toBe(2);
    expect(day.cells.find((c) => c.date === "2027-03-08")!.maxUnits).toBe(6);
    expect(resourcePeaks(day)[0]).toMatchObject({ peak: 2, maxUnits: 2, overDays: 5 });
  });

  it("the interval engine says the same", () => {
    const day = resourceOverallocation(input);
    const { summary } = intervalOverallocation(input);
    expect(summary.over).toEqual(day.over);
    expect(summary.peaks).toEqual(resourcePeaks(day));
  });

  it("levelling waits for a crane on hire from the 15th", () => {
    const crane: LevelResource = {
      id: "crane",
      name: "Mobile crane",
      type: "work",
      max_units: 1,
      availability: parseAvailability([{ from: "2027-03-15", to: null, units: 1 }]),
    };
    const r = levelResources({
      tasks: [{ id: "lift", title: "Lift steel", start: "2027-03-01", finish: "2027-03-03" }],
      resources: [crane],
      assignments: [{ task_id: "lift", resource_id: "crane", units: 1 }],
      options: { mode: "allow_finish" },
    });
    expect(r.moves.find((m) => m.taskId === "lift")?.to).toEqual({ start: "2027-03-15", finish: "2027-03-17" });
    expect(r.moves.find((m) => m.taskId === "lift")?.reason).toContain("Mobile crane not available on 1 Mar 2027");
  });

  it("a crane always available needs no move", () => {
    const r = levelResources({
      tasks: [{ id: "lift", title: "Lift steel", start: "2027-03-01", finish: "2027-03-03" }],
      resources: [{ id: "crane", name: "Mobile crane", type: "work", max_units: 1 }],
      assignments: [{ task_id: "lift", resource_id: "crane", units: 1 }],
      options: { mode: "allow_finish" },
    });
    expect(r.moves).toEqual([]);
  });
});

describe("rate tables A–E in schedule cost (1.40)", () => {
  /** Mon 1 → Fri 5 Mar 2027: five working days of 8 h. */
  const week: CostTask = { id: "pour", start_date: "2027-03-01", end_date: "2027-03-05" };
  const rates: CostRate[] = [
    { resource_id: "crew", effective_from: null, standard_rate: 100 },
    { resource_id: "crew", effective_from: null, standard_rate: 150, rate_table: "B" },
  ];
  const cost = (a: Partial<CostAssignment>) =>
    costLoad({
      tasks: [week],
      resources: [{ id: "crew", type: "work", standard_rate: 100 }],
      assignments: [{ task_id: "pour", resource_id: "crew", units: 1, ...a }],
      rates,
    }).total;

  it("costs table A by default and table B when the assignment says so", () => {
    expect(cost({})).toBe(4000);
    expect(cost({ rate_table: "A" })).toBe(4000);
    expect(cost({ rate_table: "B" })).toBe(6000);
  });

  it("a table with no rates costs table A", () => {
    expect(cost({ rate_table: "D" })).toBe(4000);
  });
});
