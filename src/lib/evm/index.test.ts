import { describe, expect, it } from "vitest";

import { computeEvm } from "@/lib/evm";

describe("computeEvm", () => {
  it("calculates CPI/SPI/EAC", () => {
    const r = computeEvm({ bac: 100_000, pv: 50_000, ev: 45_000, ac: 40_000 });
    expect(r.cv).toBe(5_000);
    expect(r.sv).toBe(-5_000);
    expect(r.cpi).toBeCloseTo(1.125);
    expect(r.spi).toBeCloseTo(0.9);
    expect(r.eac).toBeCloseTo(100_000 / 1.125);
  });
});
