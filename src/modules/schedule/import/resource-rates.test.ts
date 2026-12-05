import { describe, expect, it } from "vitest";

import { clearSeeded } from "@/lib/persistence/state";
import {
  addResource,
  addResourceRates,
  backfillFirstResourceRates,
  currentStandardRate,
  effectiveRateRows,
  firstRateRowId,
  listResourceRates,
  normalizeRateRows,
  removeResources,
  sameRateRows,
  seedResourceRates,
  setRateInForce,
  setResourceRates,
  type ScheduleResource,
} from "@/modules/schedule/import/store";

function resource(over: Partial<ScheduleResource> = {}): ScheduleResource {
  const id = `res-${Math.random().toString(36).slice(2, 10)}`;
  return addResource({
    id,
    org_id: "org-rates",
    project_id: `proj-rates-${id}`,
    msp_uid: null,
    name: "Crew",
    type: "work",
    user_id: null,
    calendar_id: null,
    standard_rate: null,
    ...over,
  });
}

const table = (resourceId: string) =>
  listResourceRates(resourceId).map((r) => [r.effective_from, r.standard_rate, r.overtime_rate]);

describe("resource rate tables", () => {
  it("normalises: sorted, one row per date, the earliest from the start", () => {
    expect(
      normalizeRateRows([
        { effective_from: "2026-06-01", standard_rate: 120, overtime_rate: 180 },
        { effective_from: "2026-03-01", standard_rate: 90 },
        { effective_from: "2026-06-01", standard_rate: 125, overtime_rate: -1 },
        { effective_from: "2026-09-01", standard_rate: -5 },
      ])
    ).toEqual([
      { effective_from: null, standard_rate: 90, overtime_rate: null },
      { effective_from: "2026-06-01", standard_rate: 125, overtime_rate: null },
    ]);
  });

  it("replaces a table and reports the rate in force today", () => {
    const r = resource({ standard_rate: 80 });
    const res = setResourceRates(
      r,
      [
        { effective_from: null, standard_rate: 80 },
        { effective_from: "2026-07-01", standard_rate: 95, overtime_rate: 140 },
      ],
      "2026-08-15"
    );
    expect(res.before).toEqual([]);
    expect(res.current).toBe(95);
    expect(table(r.id)).toEqual([
      [null, 80, null],
      ["2026-07-01", 95, 140],
    ]);
    expect(currentStandardRate(effectiveRateRows(r), "2026-01-01")).toBe(80);
  });

  it("a resource without rows uses its standard rate from the start", () => {
    const r = resource({ standard_rate: 60 });
    expect(effectiveRateRows(r)).toEqual([{ effective_from: null, standard_rate: 60, overtime_rate: null }]);
    expect(effectiveRateRows(resource())).toEqual([]);
  });

  it("setting the single rate changes only the row in force", () => {
    const r = resource({ standard_rate: 80 });
    setResourceRates(
      r,
      [
        { effective_from: null, standard_rate: 80 },
        { effective_from: "2026-07-01", standard_rate: 95 },
      ],
      "2026-08-15"
    );
    const out = setRateInForce(r, 100, "2026-08-15");
    expect(out.current).toBe(100);
    expect(table(r.id)).toEqual([
      [null, 80, null],
      ["2026-07-01", 100, null],
    ]);
    setRateInForce(r, null, "2026-08-15");
    expect(table(r.id)).toEqual([]);
  });

  it("compares tables by what they say", () => {
    expect(
      sameRateRows(
        [{ effective_from: "2020-01-01", standard_rate: 50 }],
        [{ effective_from: null, standard_rate: 50, overtime_rate: null }]
      )
    ).toBe(true);
    expect(sameRateRows([{ effective_from: null, standard_rate: 50 }], [])).toBe(false);
  });

  it("seeds imported rows, or else the standard rate", () => {
    const a = resource({ standard_rate: 40 });
    seedResourceRates(a);
    expect(table(a.id)).toEqual([[null, 40, null]]);
    const b = resource({ standard_rate: 40 });
    seedResourceRates(b, [
      { effective_from: "2026-01-01", standard_rate: 30 },
      { effective_from: "2026-05-01", standard_rate: 35 },
    ]);
    expect(table(b.id)).toEqual([
      [null, 30, null],
      ["2026-05-01", 35, null],
    ]);
    const c = resource({ type: "cost" });
    expect(seedResourceRates(c)).toEqual([]);
  });

  it("removing a resource removes its rates", () => {
    const r = resource({ standard_rate: 70 });
    seedResourceRates(r);
    removeResources([r.id]);
    expect(listResourceRates(r.id)).toEqual([]);
  });

  it("backfill gives each rated resource without rows one first row, once", () => {
    const rated = resource({ standard_rate: 85 });
    const unrated = resource();
    const tabled = resource({ standard_rate: 99 });
    addResourceRates([
      {
        id: "existing-row",
        org_id: "org-rates",
        project_id: tabled.project_id,
        resource_id: tabled.id,
        effective_from: null,
        standard_rate: 90,
        overtime_rate: null,
      },
    ]);
    clearSeeded("backfill.schedule_resource_rates");
    const first = backfillFirstResourceRates();
    expect(first.inserted).toBeGreaterThanOrEqual(1);
    expect(listResourceRates(rated.id)).toMatchObject([
      { id: firstRateRowId(rated.id), effective_from: null, standard_rate: 85, overtime_rate: null },
    ]);
    expect(listResourceRates(unrated.id)).toEqual([]);
    // Existing rows are left as they are.
    expect(table(tabled.id)).toEqual([[null, 90, null]]);
    // Flagged: a second boot adds nothing, and a forced run finds nothing to add.
    expect(backfillFirstResourceRates()).toEqual({ inserted: 0 });
    expect(backfillFirstResourceRates({ force: true })).toEqual({ inserted: 0 });
  });
});
