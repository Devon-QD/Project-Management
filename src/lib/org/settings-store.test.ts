import { beforeEach, describe, expect, it } from "vitest";

import { DEFAULT_SIDEBAR_COLOR } from "@/lib/org/sidebar-brand";
import {
  getOrgSettings,
  isOrgMfaEnabled,
  loginBrandName,
  updateOrgSettings,
} from "@/lib/org/settings-store";
import { DEMO_ORG_ID } from "@/lib/permissions";

describe("org settings store", () => {
  beforeEach(() => {
    updateOrgSettings(DEMO_ORG_ID, {
      display_name: "",
      sidebar_color: DEFAULT_SIDEBAR_COLOR,
      mfa_enabled: false,
    });
  });

  it("defaults sidebar colour to brand teal hex", () => {
    const s = getOrgSettings(DEMO_ORG_ID);
    expect(s.sidebar_color).toBe(DEFAULT_SIDEBAR_COLOR);
  });

  it("persists display name and sidebar hex", () => {
    updateOrgSettings(DEMO_ORG_ID, {
      display_name: "QA Org",
      sidebar_color: "#1d4ed8",
    });
    expect(getOrgSettings(DEMO_ORG_ID).sidebar_color).toBe("#1d4ed8");
    expect(getOrgSettings(DEMO_ORG_ID).display_name).toBe("QA Org");

    updateOrgSettings(DEMO_ORG_ID, {
      sidebar_color: DEFAULT_SIDEBAR_COLOR,
    });
    expect(getOrgSettings(DEMO_ORG_ID).display_name).toBe("QA Org");
  });

  it("defaults two-factor authentication to off", () => {
    expect(getOrgSettings(DEMO_ORG_ID).mfa_enabled).toBe(false);
    expect(isOrgMfaEnabled(DEMO_ORG_ID)).toBe(false);
  });

  it("persists the org MFA switch and treats non-true as off", () => {
    updateOrgSettings(DEMO_ORG_ID, { mfa_enabled: true });
    expect(isOrgMfaEnabled(DEMO_ORG_ID)).toBe(true);

    updateOrgSettings(DEMO_ORG_ID, { mfa_enabled: false });
    expect(isOrgMfaEnabled(DEMO_ORG_ID)).toBe(false);

    updateOrgSettings(DEMO_ORG_ID, {
      mfa_enabled: true,
      display_name: "QA Org",
    });
    expect(getOrgSettings(DEMO_ORG_ID).display_name).toBe("QA Org");
    expect(isOrgMfaEnabled(DEMO_ORG_ID)).toBe(true);
  });

  it("login chrome uses the stored org name, not the product default", () => {
    expect(loginBrandName("EdgeProjects")).toBe("EdgeProjects");
    updateOrgSettings(DEMO_ORG_ID, { display_name: "TURHC" });
    expect(loginBrandName("EdgeProjects")).toBe("TURHC");
  });
});