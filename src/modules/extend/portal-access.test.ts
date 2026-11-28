import { describe, expect, it } from "vitest";

import { portalEntitlements, portalHomeForEmail } from "@/modules/extend/portal-access";

describe("portal entitlements", () => {
  it("gives clients RFIs and punch, not staff tasks", () => {
    expect(portalEntitlements("client")).toEqual({
      tasks: false,
      rfis: true,
      punch: true,
      submittals: false,
    });
  });

  it("gives subs punch and submittals", () => {
    expect(portalEntitlements("subcontractor")).toEqual({
      tasks: false,
      rfis: false,
      punch: true,
      submittals: true,
    });
  });

  it("routes known portal emails to the matching portal", () => {
    expect(portalHomeForEmail("client@portal.pm-tu.local")).toBe("/portal/client");
    expect(portalHomeForEmail("sub@portal.pm-tu.local")).toBe("/portal/sub");
    expect(portalHomeForEmail("d3serv@outlook.com")).toBeNull();
  });
});
