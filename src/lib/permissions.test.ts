import { describe, expect, it } from "vitest";

import {
  DEMO_ORG_ID,
  PERMISSION_MODULES,
  SYSTEM_ROLES,
  permissionKey,
} from "@/lib/permissions";
import { ROLE_PERMISSION_MATRIX } from "@/lib/permissions/matrix";

describe("permissions catalogue", () => {
  it("includes core modules from Appendix C", () => {
    expect(PERMISSION_MODULES).toContain("projects");
    expect(PERMISSION_MODULES).toContain("procurement");
    expect(PERMISSION_MODULES).toContain("audit");
  });

  it("includes certificates (Payments) and disputes (Phase 3)", () => {
    expect(PERMISSION_MODULES).toContain("certificates");
    expect(PERMISSION_MODULES).toContain("disputes");
    const keys = Object.values(ROLE_PERMISSION_MATRIX).flatMap((rows) =>
      rows.map((p) => p.key)
    );
    expect(keys.some((k) => k.startsWith("certificates."))).toBe(true);
    expect(keys.some((k) => k.startsWith("disputes."))).toBe(true);
  });

  it("includes live modules that used to be missing from the matrix", () => {
    for (const mod of [
      "diary",
      "drawings",
      "qty",
      "cash_flow",
      "mobile",
      "masters",
      "what_if",
      "heatmap",
      "complete",
    ]) {
      expect(PERMISSION_MODULES).toContain(mod);
    }
    const keys = Object.values(ROLE_PERMISSION_MATRIX).flatMap((rows) =>
      rows.map((p) => p.key)
    );
    expect(keys).toContain("diary.view");
    expect(keys).toContain("drawings.view");
    expect(keys).toContain("qty.view");
    expect(keys).toContain("cash_flow.view");
    expect(keys).toContain("mobile.view");
    expect(keys).toContain("masters.manage");
    expect(keys).toContain("what_if.manage");
    expect(keys).toContain("heatmap.view");
    expect(keys).toContain("complete.manage");
  });

  it("builds module.action keys", () => {
    expect(permissionKey("tasks", "edit")).toBe("tasks.edit");
  });

  it("includes schedule.import and schedule.export", () => {
    const keys = Object.values(ROLE_PERMISSION_MATRIX).flatMap((rows) =>
      rows.map((p) => p.key)
    );
    expect(keys).toContain("schedule.import");
    expect(keys).toContain("schedule.export");
    const pm = new Set(
      ROLE_PERMISSION_MATRIX["Project Manager"].map((p) => p.key)
    );
    expect(pm.has("schedule.import")).toBe(true);
    expect(pm.has("schedule.export")).toBe(true);
    const viewer = new Set(ROLE_PERMISSION_MATRIX.Viewer.map((p) => p.key));
    expect(viewer.has("schedule.export")).toBe(true);
    expect(viewer.has("schedule.import")).toBe(false);
  });

  it("lists five system roles", () => {
    expect(SYSTEM_ROLES).toHaveLength(5);
    expect(SYSTEM_ROLES).toContain("Admin");
  });

  it("exposes stable demo org id for local seed", () => {
    expect(DEMO_ORG_ID).toMatch(/^00000000-0000-4000-8000-/);
  });
});
