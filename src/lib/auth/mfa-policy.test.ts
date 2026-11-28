import { beforeEach, describe, expect, it } from "vitest";

import { loginRequiresMfa } from "@/lib/auth/mfa-policy";
import { updateOrgSettings } from "@/lib/org/settings-store";
import { DEMO_ORG_ID } from "@/lib/permissions";

const admin = { org_id: DEMO_ORG_ID, mfa_required: true };
const viewer = { org_id: DEMO_ORG_ID, mfa_required: false };

describe("org MFA login policy", () => {
  beforeEach(() => {
    updateOrgSettings(DEMO_ORG_ID, { mfa_enabled: false });
  });

  it("skips /login/mfa when the org switch is off, even for admins", () => {
    expect(loginRequiresMfa(admin)).toBe(false);
    expect(loginRequiresMfa(viewer)).toBe(false);
  });

  it("requires MFA for flagged users only when the org switch is on", () => {
    updateOrgSettings(DEMO_ORG_ID, { mfa_enabled: true });
    expect(loginRequiresMfa(admin)).toBe(true);
    expect(loginRequiresMfa(viewer)).toBe(false);
  });

  it("requires MFA for an enrolled TOTP secret even if mfa_required is off", () => {
    updateOrgSettings(DEMO_ORG_ID, { mfa_enabled: true });
    expect(
      loginRequiresMfa({
        ...viewer,
        mfa_secret: "JBSWY3DPEHPK3PXP",
      })
    ).toBe(true);
  });
});
