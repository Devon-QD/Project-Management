import { describe, expect, it } from "vitest";

import { formatDateRange, formatDayMonth } from "@/lib/format";

describe("formatDateRange", () => {
  it("drops the repeated year", () => {
    expect(formatDateRange("2026-01-06", "2026-04-30")).toBe("6 Jan – 30 Apr 2026");
  });
  it("keeps both years across a year end", () => {
    expect(formatDateRange("2025-12-06", "2026-04-30")).toBe("6 Dec 2025 – 30 Apr 2026");
  });
  it("reads naturally with a missing end", () => {
    expect(formatDateRange(null, null)).toBe("No dates yet");
    expect(formatDateRange("2026-01-06", null)).toBe("From 6 Jan 2026");
    expect(formatDateRange(undefined, "2026-04-30")).toBe("Until 30 Apr 2026");
  });
  it("formats a single day", () => {
    expect(formatDayMonth("2027-04-04")).toBe("4 Apr 2027");
  });
});
