import { describe, expect, it } from "vitest";

import { weatherLabel } from "@/modules/field/weather";

describe("weatherLabel", () => {
  it("maps WMO codes used on site diaries", () => {
    expect(weatherLabel(0)).toBe("Clear");
    expect(weatherLabel(2)).toBe("Partly cloudy");
    expect(weatherLabel(63)).toBe("Rain");
    expect(weatherLabel(null)).toBe("Not recorded");
  });
});
