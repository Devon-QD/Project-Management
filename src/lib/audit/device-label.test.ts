import { describe, expect, it } from "vitest";

import { deviceLabelFromUserAgent } from "@/lib/audit/device-label";

describe("deviceLabelFromUserAgent", () => {
  it("labels Chrome on macOS", () => {
    expect(
      deviceLabelFromUserAgent(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
      )
    ).toBe("Chrome · macOS");
  });

  it("returns Unknown device when empty", () => {
    expect(deviceLabelFromUserAgent(null)).toBe("Unknown device");
    expect(deviceLabelFromUserAgent("")).toBe("Unknown device");
  });
});
