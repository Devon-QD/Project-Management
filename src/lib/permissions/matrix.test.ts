import { describe, expect, it } from "vitest";

import { roleHasPermission } from "@/lib/permissions/matrix";

describe("roleHasPermission matrix", () => {
  it("Admin can manage users", () => {
    expect(roleHasPermission("Admin", "users.manage")).toBe(true);
  });

  it("Viewer cannot edit tasks", () => {
    expect(roleHasPermission("Viewer", "tasks.edit")).toBe(false);
  });

  it("Viewer can view projects", () => {
    expect(roleHasPermission("Viewer", "projects.view")).toBe(true);
  });

  it("Site Staff can edit tasks", () => {
    expect(roleHasPermission("Site Staff", "tasks.edit")).toBe(true);
  });

  it("Project Manager approve respects money limit", () => {
    expect(
      roleHasPermission("Project Manager", "procurement.approve", {
        amount: 40_000,
      })
    ).toBe(true);
    expect(
      roleHasPermission("Project Manager", "procurement.approve", {
        amount: 60_000,
      })
    ).toBe(false);
  });

  it("PM cannot manage users", () => {
    expect(roleHasPermission("Project Manager", "users.manage")).toBe(false);
  });
});
