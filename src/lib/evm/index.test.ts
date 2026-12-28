import { describe, expect, it } from "vitest";

import { computeEvm, tcpi } from "@/lib/evm";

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

describe("tcpi", () => {
  it("is the CPI the remaining work needs", () => {
    expect(tcpi({ bac: 100, ev: 40, ac: 50 })).toBeCloseTo(1.2);
    expect(tcpi({ bac: 100, ev: 50, ac: 40 })).toBeCloseTo(50 / 60);
  });
  it("is blank with no budget, no work left, or the budget spent", () => {
    expect(tcpi({ bac: 0, ev: 0, ac: 5 })).toBeNull();
    expect(tcpi({ bac: 100, ev: 100, ac: 90 })).toBeNull();
    expect(tcpi({ bac: 100, ev: 60, ac: 100 })).toBeNull();
  });
});
