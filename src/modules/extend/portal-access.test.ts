import { describe, expect, it } from "vitest";

import { DEMO_PROJECT_ID } from "@/lib/demo/seed";
import { ROLE_IDS } from "@/lib/permissions";
import { portalEntitlements, portalHomeForEmail, resolvePortalAccess } from "@/modules/extend/portal-access";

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

  const org_id = "00000000-0000-4000-8000-000000000001";

  it("refuses a portal guest the other portal, and staff a project they are not on", () => {
    const guest = {
      org_id,
      sub: "guest",
      email: "sub@portal.pm-tu.local",
      role_name: "Viewer",
      role_id: ROLE_IDS.Viewer,
    };
    expect(resolvePortalAccess(guest, "subcontractor")?.projectId).toBe(DEMO_PROJECT_ID);
    expect(resolvePortalAccess(guest, "client")).toBeNull();
    expect(
      resolvePortalAccess({ ...guest, email: "outsider@example.test" }, "client")
    ).toBeNull();
    expect(
      resolvePortalAccess(
        { ...guest, email: "boss@example.test", role_name: "Admin", role_id: ROLE_IDS.Admin },
        "client"
      )?.preview
    ).toBe(true);
  });
});
