import { describe, expect, it } from "vitest";

import { formatDate, formatMoney } from "@/lib/format";

describe("formatMoney", () => {
  it("formats TTD with TT$ and two decimals", () => {
    expect(formatMoney(1250000)).toBe("TT$1,250,000.00");
  });

  it("formats USD with US$", () => {
    expect(formatMoney(10, "USD")).toBe("US$10.00");
  });

  it("returns em dash for NaN", () => {
    expect(formatMoney("nope")).toBe("—");
  });
});

describe("formatDate", () => {
  it("formats ISO dates as DD/MM/YYYY in Port of Spain", () => {
    // Fixed UTC noon → same calendar day in America/Port_of_Spain (UTC-4)
    expect(formatDate("2026-11-24T16:00:00.000Z")).toBe("24/11/2026");
  });

  it("keeps a plain calendar date on its own day", () => {
    expect(formatDate("2026-12-20")).toBe("20/12/2026");
    expect(formatDate("2026-12-20", { withTime: true })).toBe("20/12/2026");
  });

  it("returns em dash for empty values", () => {
    expect(formatDate(null)).toBe("—");
    expect(formatDate(undefined)).toBe("—");
  });
});
