import { describe, expect, it } from "vitest";

import {
  formatTotpSecret,
  generateTotpSecret,
  isLocalMfaBypassEnabled,
  LOCAL_MFA_FALLBACK_CODE,
  otpauthUri,
  totpAt,
  verifyTotp,
} from "@/lib/auth/totp";

describe("local TOTP", () => {
  it("rejects a non-6-digit code", () => {
    expect(verifyTotp("JBSWY3DPEHPK3PXP", "123")).toBe(false);
    expect(verifyTotp("JBSWY3DPEHPK3PXP", "abcdef")).toBe(false);
  });

  it("does not treat 123456 as a TOTP unless it actually matches the secret", () => {
    expect(verifyTotp("JBSWY3DPEHPK3PXP", LOCAL_MFA_FALLBACK_CODE)).toBe(false);
  });

  it("generates a secret that verifyTotp accepts for totpAt", () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(verifyTotp(secret, totpAt(secret))).toBe(true);
    expect(formatTotpSecret(secret).replace(/\s/g, "")).toBe(secret);
  });

  it("builds an otpauth URI for authenticator apps", () => {
    const uri = otpauthUri({
      secret: "JBSWY3DPEHPK3PXP",
      account: "d3serv@outlook.com",
      issuer: "EdgeProjects",
    });
    expect(uri).toContain("otpauth://totp/");
    expect(uri).toContain("secret=JBSWY3DPEHPK3PXP");
    expect(uri).toContain("issuer=EdgeProjects");
  });

  it("reads the bypass env as off unless explicitly set", () => {
    const prev = process.env.PM_TU_LOCAL_MFA_BYPASS;
    delete process.env.PM_TU_LOCAL_MFA_BYPASS;
    expect(isLocalMfaBypassEnabled()).toBe(false);
    process.env.PM_TU_LOCAL_MFA_BYPASS = "on";
    expect(isLocalMfaBypassEnabled()).toBe(true);
    if (prev === undefined) delete process.env.PM_TU_LOCAL_MFA_BYPASS;
    else process.env.PM_TU_LOCAL_MFA_BYPASS = prev;
  });
});
