import { describe, expect, it } from "vitest";

import {
  beginTotpEnrollment,
  clearTotpEnrollment,
  peekTotpEnrollment,
  takeTotpEnrollment,
} from "@/lib/auth/totp-enroll";

describe("totp enrollment pending map", () => {
  it("stores, peeks, takes, and clears a secret", () => {
    const userId = "totp-enroll-test-user";
    clearTotpEnrollment(userId);
    beginTotpEnrollment(userId, "JBSWY3DPEHPK3PXP");
    expect(peekTotpEnrollment(userId)).toBe("JBSWY3DPEHPK3PXP");
    expect(takeTotpEnrollment(userId)).toBe("JBSWY3DPEHPK3PXP");
    expect(peekTotpEnrollment(userId)).toBeNull();
    beginTotpEnrollment(userId, "AGAIN");
    clearTotpEnrollment(userId);
    expect(peekTotpEnrollment(userId)).toBeNull();
  });
});
