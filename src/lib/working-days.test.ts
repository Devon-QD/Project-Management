import { describe, expect, it } from "vitest";

import {
  addWorkingDays,
  isWorkingDay,
  workingDayAxis,
  workingDaysBetween,
} from "@/lib/working-days";

describe("working-days", () => {
  it("skips weekends", () => {
    // 2026-01-09 is Friday → +1 WD = Monday 12th
    expect(addWorkingDays("2026-01-09", 1)).toBe("2026-01-12");
    expect(isWorkingDay("2026-01-10")).toBe(false);
  });

  it("skips Independence Day", () => {
    // 2026-08-28 Friday → +1 skips weekend + Mon 31 holiday → Tue Sep 1
    expect(addWorkingDays("2026-08-28", 1)).toBe("2026-09-01");
  });
});

describe("working-day axis", () => {
  const MON_FRI = {
    weekdays: [false, true, true, true, true, true, false],
    exceptions: [{ date: "2026-02-09", working: false }],
  };

  // 2026-02-02 is a Monday; Monday 9 Feb is a holiday here.
  it("maps working-day offsets to dates and back", () => {
    const axis = workingDayAxis("2026-02-02", MON_FRI);
    expect(axis.at(0)).toBe("2026-02-02");
    expect(axis.at(4)).toBe("2026-02-06");
    expect(axis.at(5)).toBe("2026-02-10");
    expect(axis.index("2026-02-10")).toBe(5);
    // A weekend or holiday counts like the next working day.
    expect(axis.index("2026-02-07")).toBe(5);
    expect(axis.index("2026-02-09")).toBe(5);
  });

  it("goes before the origin with negative offsets", () => {
    const axis = workingDayAxis("2026-02-02", MON_FRI);
    expect(axis.at(-1)).toBe("2026-01-30");
    expect(axis.index("2026-01-30")).toBe(-1);
    expect(axis.index("2026-01-26")).toBe(-5);
  });

  it("matches workingDaysBetween", () => {
    const axis = workingDayAxis("2026-02-02", MON_FRI);
    for (const d of ["2026-01-20", "2026-02-02", "2026-02-11", "2026-03-31"]) {
      expect(axis.index(d)).toBe(workingDaysBetween("2026-02-02", d, MON_FRI));
    }
  });
});
