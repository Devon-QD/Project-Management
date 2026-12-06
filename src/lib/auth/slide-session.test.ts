import { describe, expect, it } from "vitest";

import { slidSessionExpiry } from "./slide-session";

describe("slidSessionExpiry", () => {
  const now = 1_800_000_000;
  it("adds one idle window to what was left, up to two windows from now", () => {
    expect(slidSessionExpiry(now + 600, now, 30)).toBe(now + 600 + 1800);
    expect(slidSessionExpiry(now + 3000, now, 30)).toBe(now + 3600);
    expect(slidSessionExpiry(now + 1, now, 30)).toBe(now + 1 + 1800);
  });
  it("does not revive an expired session", () => {
    expect(slidSessionExpiry(now, now, 30)).toBeNull();
    expect(slidSessionExpiry(now - 5, now, 30)).toBeNull();
  });
});
