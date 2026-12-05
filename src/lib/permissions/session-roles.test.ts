import { describe, expect, it } from "vitest";

import { ROLE_IDS } from "@/lib/permissions";
import {
  canManageProcurementPhase,
  collectRoleIds,
  collectRoleNames,
  formatRoleNames,
  pickPrimaryRole,
  rolesHavePermission,
  sessionHasSystemRole,
  sessionIsAdmin,
} from "@/lib/permissions/session-roles";

describe("session multi-role helpers", () => {
  it("collects role ids/names from arrays and primary fields", () => {
    expect(
      collectRoleIds({
        role_id: ROLE_IDS["Site Staff"],
        role_ids: [ROLE_IDS["Site Staff"], ROLE_IDS["Procurement Officer"]],
      })
    ).toEqual([
      ROLE_IDS["Site Staff"],
      ROLE_IDS["Procurement Officer"],
    ]);
    expect(
      collectRoleNames({
        role_name: "Site Staff",
        role_names: ["Site Staff", "Procurement Officer"],
      })
    ).toEqual(["Site Staff", "Procurement Officer"]);
  });

  it("migrates single-role bearers", () => {
    expect(
      collectRoleNames({ role_name: "Viewer", role_id: ROLE_IDS.Viewer })
    ).toEqual(["Viewer"]);
  });

  it("prefers Admin as primary", () => {
    const primary = pickPrimaryRole([
      { id: ROLE_IDS["Site Staff"], name: "Site Staff", system_key: "Site Staff" },
      { id: ROLE_IDS.Admin, name: "Admin", system_key: "Admin" },
    ]);
    expect(primary?.id).toBe(ROLE_IDS.Admin);
  });

  it("ORs permission grants across roles", () => {
    expect(
      rolesHavePermission(["Site Staff", "Procurement Officer"], "procurement.create")
    ).toBe(true);
    expect(rolesHavePermission(["Site Staff"], "procurement.create")).toBe(false);
  });

  it("detects Admin and Procurement among dual roles", () => {
    const dual = {
      role_id: ROLE_IDS["Site Staff"],
      role_name: "Site Staff",
      role_ids: [ROLE_IDS["Site Staff"], ROLE_IDS["Procurement Officer"]],
      role_names: ["Site Staff", "Procurement Officer"],
    };
    expect(sessionHasSystemRole(dual, "Procurement Officer")).toBe(true);
    expect(sessionIsAdmin(dual)).toBe(false);
    expect(canManageProcurementPhase(dual)).toBe(true);
    expect(
      canManageProcurementPhase({
        role_id: ROLE_IDS["Project Manager"],
        role_name: "Project Manager",
      })
    ).toBe(false);
    expect(
      canManageProcurementPhase({
        role_id: ROLE_IDS.Admin,
        role_name: "Admin",
      })
    ).toBe(true);
  });

  it("formats role labels", () => {
    expect(formatRoleNames(["Site Staff", "Procurement Officer"])).toBe(
      "Site Staff · Procurement Officer"
    );
  });
});
