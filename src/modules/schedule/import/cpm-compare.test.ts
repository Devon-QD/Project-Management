import { describe, expect, it } from "vitest";

import {
  compareCanonicalToCpm,
  cpmWouldMove,
} from "@/modules/schedule/import/cpm-compare";
import { parseCsvSchedule } from "@/modules/schedule/import/csv-schedule";

describe("compareCanonicalToCpm", () => {
  it("flags a successor whose file start is earlier than CPM", () => {
    const parsed = parseCsvSchedule(
      [
        "ID,Name,Start,Finish,Predecessors",
        "1,Mobilise,2026-02-02,2026-02-06,",
        "2,Piling,2026-02-02,2026-02-10,1FS",
      ].join("\n")
    );
    const deltas = compareCanonicalToCpm(parsed);
    const pile = deltas.find((d) => d.name === "Piling")!;
    expect(cpmWouldMove(pile)).toBe(true);
    expect(pile.startShiftDays).toBeGreaterThan(0);
  });
});
