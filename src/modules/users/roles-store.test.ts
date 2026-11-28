import { afterEach, describe, expect, it } from "vitest";

import { listLocalUsers } from "@/lib/auth/local-users";
import { ROLE_IDS } from "@/lib/permissions";
import { allPermissionKeys } from "@/lib/permissions/catalogue";
import {
  roleHasPermission,
  clearLivePermissionMatrix,
} from "@/lib/permissions/matrix";
import {
  ensureLiveRoles,
  findLiveRole,
  isAdminRole,
  listLiveRoles,
  resetLiveRole,
  updateLiveRole,
} from "@/modules/users/roles-store";

afterEach(() => {
  for (const id of [ROLE_IDS.Viewer, ROLE_IDS.Admin]) {
    const role = findLiveRole(id);
    if (role) resetLiveRole(role.id);
  }
  clearLivePermissionMatrix();
  ensureLiveRoles();
});

describe("live roles store", () => {
  it("merges catalogue keys onto every system role", () => {
    ensureLiveRoles();
    const roles = listLiveRoles();
    expect(roles).toHaveLength(5);
    const admin = roles.find((r) => r.system_key === "Admin")!;
    const keys = new Set(admin.permissions.map((p) => p.key));
    for (const key of allPermissionKeys()) {
      expect(keys.has(key)).toBe(true);
    }
  });

  it("keeps people on a role when the display name changes", () => {
    const before = listLocalUsers().filter((u) => u.role_id === ROLE_IDS.Viewer);
    expect(before.length).toBeGreaterThan(0);
    const renamed = updateLiveRole(ROLE_IDS.Viewer, { name: "Read only" });
    expect("error" in renamed).toBe(false);
    if ("error" in renamed) throw new Error(renamed.error);
    expect(renamed.name).toBe("Read only");
    const after = listLocalUsers().filter((u) => u.role_id === ROLE_IDS.Viewer);
    expect(after.length).toBe(before.length);
    expect(after.every((u) => u.role_name === "Read only")).toBe(true);
    expect(roleHasPermission("Read only", "projects.view")).toBe(true);
    expect(roleHasPermission(ROLE_IDS.Viewer, "projects.view")).toBe(true);
  });

  it("refuses to strip Admin of roles.manage", () => {
    const admin = findLiveRole(ROLE_IDS.Admin)!;
    const result = updateLiveRole(admin.id, {
      permissions: admin.permissions.filter((p) => p.key !== "roles.manage"),
    });
    expect(result).toMatchObject({
      error: expect.stringContaining("roles.manage"),
    });
  });

  it("isAdminRole follows system_key after rename", () => {
    expect(isAdminRole("Admin", ROLE_IDS.Admin)).toBe(true);
    const renamed = updateLiveRole(ROLE_IDS.Admin, { name: "Owner" });
    expect("error" in renamed).toBe(false);
    expect(isAdminRole("Owner", ROLE_IDS.Admin)).toBe(true);
    updateLiveRole(ROLE_IDS.Admin, { name: "Admin" });
  });
});
