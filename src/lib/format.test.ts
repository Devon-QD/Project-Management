import { describe, expect, it } from "vitest";

import { formatDate, formatMoney, formatMonth } from "@/lib/format";

describe("formatMoney", () => {
  it("formats TTD with TT$ and two decimals", () => {
    expect(formatMoney(1250000)).toBe("TT$1,250,000.00");
  });

  it("formats USD with US$", () => {
    expect(formatMoney(10, "USD")).toBe("US$10.00");
  });

  it("puts the minus sign before the currency", () => {
    expect(formatMoney(-591971.63)).toBe("-TT$591,971.63");
    expect(formatMoney(-10, "USD")).toBe("-US$10.00");
    expect(formatMoney(-1185377, "TTD", { compact: true })).toBe("-TT$1.2M");
    expect(formatMoney(-0.001)).toBe("TT$0.00");
  });

  it("returns em dash for NaN", () => {
    expect(formatMoney("nope")).toBe("—");
  });
});

describe("formatDate", () => {
  it("formats dates as 24 Nov 2026 in Port of Spain", () => {
    // Fixed UTC noon → same calendar day in America/Port_of_Spain (UTC-4)
    expect(formatDate("2026-11-24T16:00:00.000Z")).toBe("24 Nov 2026");
  });

  it("keeps a plain calendar date on its own day", () => {
    expect(formatDate("2026-12-20")).toBe("20 Dec 2026");
    expect(formatDate("2026-12-20", { withTime: true })).toBe("20 Dec 2026");
  });

  it("adds the time after the date", () => {
    expect(formatDate("2026-12-29T14:05:00Z", { withTime: true })).toBe("29 Dec 2026, 10:05 am");
  });

  it("names the month on a chart", () => {
    expect(formatMonth("2026-11")).toBe("Nov 26");
    expect(formatMonth("2027-01-31")).toBe("Jan 27");
    expect(formatMonth("2026-11", true)).toBe("Nov 2026");
    expect(formatMonth("Final account")).toBe("Final account");
  });

  it("returns em dash for empty values", () => {
    expect(formatDate(null)).toBe("—");
    expect(formatDate(undefined)).toBe("—");
  });
});
