import { describe, expect, it } from "vitest";

import type { OverallocCell, OverallocResult } from "@/lib/schedule/overallocation";
import {
  isPackedOverallocation,
  packOverallocation,
  unpackOverallocation,
} from "@/lib/schedule/overallocation-pack";

function cell(p: Partial<OverallocCell>): OverallocCell {
  return { resourceId: "r1", resourceName: "Crane", date: "2026-03-02", units: 1, maxUnits: 1, hours: 8, ...p };
}

/** Through JSON, as the result travels to the browser. */
const wire = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

describe("overallocation packing", () => {
  it("round-trips cells, overtime, caps, over list and extras", () => {
    const cells = [
      cell({}),
      cell({ date: "2026-03-03", units: 1.5, hours: 12, overtime: 2 }),
      cell({ resourceId: "r2", resourceName: "Crew A", units: 0.25, maxUnits: 2, hours: 2 }),
      cell({ resourceId: "r2", resourceName: "Crew A", date: "1969-12-31", overtime: 0, overtimeCap: "Overtime cap 10 h/week: 14 h planned" }),
    ];
    const result: OverallocResult = {
      cells,
      over: [cells[1]!, cells[3]!],
      resourceTasks: { r1: ["t1", "t2"], r2: [] },
      overtimeWeeks: [
        { resourceId: "r2", resourceName: "Crew A", week: "1969-12-29", hours: 14, cap: 10, over: true, reason: "x" },
      ],
    };
    const packed = packOverallocation(result);
    expect(isPackedOverallocation(packed)).toBe(true);
    const back = unpackOverallocation(wire(packed));
    expect(back).toEqual(wire(result));
    // `over` points at the rebuilt cells, as the original did.
    expect(back.over[0]).toBe(back.cells[1]);
    expect(back.cells[0]).not.toHaveProperty("overtime");
  });

  it("is much smaller than the plain form on a large load", () => {
    const cells: OverallocCell[] = [];
    for (let r = 0; r < 100; r++) {
      for (let d = 0; d < 200; d++) {
        cells.push(
          cell({
            resourceId: `00000000-0000-4000-8000-${String(r).padStart(12, "0")}`,
            resourceName: `Resource number ${r}`,
            date: new Date(Date.UTC(2026, 0, 1 + d)).toISOString().slice(0, 10),
            units: (d % 7) / 4,
            hours: (d % 7) * 2,
          })
        );
      }
    }
    const result: OverallocResult = { cells, over: cells.filter((c) => c.units > c.maxUnits) };
    const plain = JSON.stringify(result).length;
    const packed = JSON.stringify(packOverallocation(result)).length;
    expect(packed).toBeLessThan(plain / 4);
    expect(unpackOverallocation(wire(packOverallocation(result)))).toEqual(wire(result));
  });

  it("keeps dates that are not plain YYYY-MM-DD as strings", () => {
    const cells = [cell({ date: "2026-03-02" }), cell({ date: "2026-02-30" }), cell({ date: "" })];
    const packed = packOverallocation({ cells, over: [cells[1]!] });
    expect(isPackedOverallocation(packed) && packed.date).toBeTruthy();
    expect(unpackOverallocation(wire(packed))).toEqual(wire({ cells, over: [cells[1]!] }));
  });

  it("leaves results it cannot pack exactly as they are", () => {
    const stray = cell({ date: "2026-04-01" });
    const notInCells: OverallocResult = { cells: [cell({})], over: [stray] };
    expect(packOverallocation(notInCells)).toBe(notInCells);
    const extraField = { cells: [{ ...cell({}), note: "x" } as OverallocCell], over: [] };
    expect(packOverallocation(extraField)).toBe(extraField);
    const undefinedOvertime = { cells: [cell({ overtime: undefined })], over: [] };
    expect(packOverallocation(undefinedOvertime)).toBe(undefinedOvertime);
    // A plain result passes straight through unpack.
    expect(unpackOverallocation(notInCells)).toBe(notInCells);
  });

  it("packs an empty result", () => {
    expect(unpackOverallocation(wire(packOverallocation({ cells: [], over: [] })))).toEqual({ cells: [], over: [] });
  });
});
