import { describe, expect, it } from "vitest";

import { RECENT_BASELINE_MS, withRecentBaselines } from "./recent-baselines";

const imported = { id: "a", name: "Imported", slot: null as number | null };
const old1 = { id: "b", name: "Old", slot: 1 as number | null };
const tender = { id: "t", name: "Tender", slot: 1 as number | null };

describe("withRecentBaselines", () => {
  it("keeps a just-saved baseline a stale list leaves out, and gives it its number", () => {
    const r = withRecentBaselines([imported, old1], [{ baseline: tender, at: 1_000 }], 2_000);
    expect(r.list.map((b) => [b.name, b.slot])).toEqual([
      ["Imported", null],
      ["Old", null],
      ["Tender", 1],
    ]);
    expect(r.recent).toHaveLength(1);
  });

  it("lets go once a list includes it, and takes that list as it is", () => {
    const fresh = [imported, { ...old1, slot: null }, tender];
    const r = withRecentBaselines(fresh, [{ baseline: tender, at: 1_000 }], 2_000);
    expect(r.list).toEqual(fresh);
    expect(r.recent).toEqual([]);
  });

  it("lets go after a minute, so a baseline deleted elsewhere doesn't linger", () => {
    const r = withRecentBaselines([imported], [{ baseline: tender, at: 1_000 }], 1_000 + RECENT_BASELINE_MS);
    expect(r.list).toEqual([imported]);
    expect(r.recent).toEqual([]);
  });

  it("changes nothing when nothing was saved here", () => {
    const r = withRecentBaselines([imported, old1], [], 5_000);
    expect(r.list).toEqual([imported, old1]);
  });
});
