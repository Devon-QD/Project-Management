import { describe, expect, it } from "vitest";

import { addCalendarDays, calendarDaysBetween } from "@/modules/contracts/calendar";

describe("contract calendar days", () => {
  it("adds calendar days across month boundaries", () => {
    expect(addCalendarDays("2026-01-28", 28)).toBe("2026-02-25");
  });

  it("counts inclusive span between ISO dates", () => {
    expect(calendarDaysBetween("2026-01-01", "2026-01-29")).toBe(28);
  });
});