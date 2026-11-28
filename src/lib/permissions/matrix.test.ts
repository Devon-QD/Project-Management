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

  it("Site Staff own-scope edits require own scopeNeeded", () => {
    expect(
      roleHasPermission("Site Staff", "tasks.edit", { scopeNeeded: "own" })
    ).toBe(true);
    expect(
      roleHasPermission("Site Staff", "tasks.edit", { scopeNeeded: "project" })
    ).toBe(false);
    expect(
      roleHasPermission("Site Staff", "field.edit", { scopeNeeded: "project" })
    ).toBe(false);
  });

  it("Project Manager project-scope edits satisfy own and project", () => {
    expect(
      roleHasPermission("Project Manager", "tasks.edit", { scopeNeeded: "own" })
    ).toBe(true);
    expect(
      roleHasPermission("Project Manager", "tasks.edit", { scopeNeeded: "project" })
    ).toBe(true);
    expect(
      roleHasPermission("Project Manager", "tasks.edit", { scopeNeeded: "all" })
    ).toBe(false);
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

  it("Admin and PM can delete directory entries; only directory managers restore", () => {
    expect(roleHasPermission("Admin", "directory.delete")).toBe(true);
    expect(roleHasPermission("Project Manager", "directory.delete")).toBe(true);
    expect(roleHasPermission("Project Manager", "directory.manage")).toBe(false);
    expect(roleHasPermission("Site Staff", "directory.delete")).toBe(false);
    expect(roleHasPermission("Viewer", "directory.delete")).toBe(false);
  });

  it("PM cannot manage users", () => {
    expect(roleHasPermission("Project Manager", "users.manage")).toBe(false);
  });

  it("Admin has live-module keys", () => {
    expect(roleHasPermission("Admin", "diary.manage")).toBe(true);
    expect(roleHasPermission("Admin", "masters.manage")).toBe(true);
    expect(roleHasPermission("Admin", "what_if.manage")).toBe(true);
    expect(roleHasPermission("Admin", "complete.manage")).toBe(true);
  });

  it("Viewer can view new modules but not complete a project", () => {
    expect(roleHasPermission("Viewer", "diary.view")).toBe(true);
    expect(roleHasPermission("Viewer", "heatmap.view")).toBe(true);
    expect(roleHasPermission("Viewer", "complete.manage")).toBe(false);
  });
});
