import { describe, expect, it } from "vitest";

import { addWorkingDays, isWorkingDay } from "@/lib/working-days";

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
