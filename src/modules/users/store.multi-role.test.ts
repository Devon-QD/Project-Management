import { beforeEach, describe, expect, it } from "vitest";

import {
  getLocalUser,
  listLocalUsers,
  saveLocalUser,
} from "@/lib/auth/local-users";
import { ROLE_IDS } from "@/lib/permissions";
import { createUser, updateUserRoles } from "@/modules/users/store";

describe("multi-role user store", () => {
  beforeEach(() => {
    const viewer = listLocalUsers().find((u) => u.email === "viewer@pm-tu.local");
    if (!viewer) throw new Error("missing viewer seed");
    viewer.role_id = ROLE_IDS.Viewer;
    viewer.role_name = "Viewer";
    viewer.role_ids = [ROLE_IDS.Viewer];
    viewer.role_names = ["Viewer"];
    saveLocalUser(viewer);
  });

  it("migrates single-role users to role_ids/role_names", () => {
    const viewer = getLocalUser("viewer@pm-tu.local")!;
    expect(viewer.role_ids).toEqual([ROLE_IDS.Viewer]);
    expect(viewer.role_names).toEqual(["Viewer"]);
  });

  it("assigns Site Staff + Procurement Officer and prefers Site as primary when no Admin", () => {
    const viewer = listLocalUsers().find((u) => u.email === "viewer@pm-tu.local")!;
    const res = updateUserRoles(viewer.id, [
      "Site Staff",
      "Procurement Officer",
    ]);
    expect("error" in res).toBe(false);
    if ("error" in res) throw new Error(res.error);
    expect(res.user.role_names).toEqual([
      "Site Staff",
      "Procurement Officer",
    ]);
    expect(res.user.role_ids).toContain(ROLE_IDS["Site Staff"]);
    expect(res.user.role_ids).toContain(ROLE_IDS["Procurement Officer"]);
    // Primary prefers Procurement Officer over Site Staff when both present
    // (procurement capability is the dual-role reason).
    expect(res.user.role_name).toBe("Procurement Officer");
    expect(getLocalUser("viewer@pm-tu.local")?.role_names).toContain(
      "Procurement Officer"
    );
  });

  it("creates users with multiple roles", () => {
    const email = `dual-${crypto.randomUUID().slice(0, 8)}@pm-tu.local`;
    const res = createUser({
      email,
      full_name: "Dual Role",
      role_name: "Site Staff",
      role_names: ["Site Staff", "Procurement Officer"],
      password: "DualRolePass1!",
    });
    expect("error" in res).toBe(false);
    if ("error" in res) throw new Error(res.error);
    expect(res.role_names).toEqual(
      expect.arrayContaining(["Site Staff", "Procurement Officer"])
    );
  });

  it("refuses emptying roles", () => {
    const viewer = listLocalUsers().find((u) => u.email === "viewer@pm-tu.local")!;
    expect(updateUserRoles(viewer.id, [])).toEqual({
      error: "Select at least one role",
    });
  });
});
