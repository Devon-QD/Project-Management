import { describe, expect, it } from "vitest";

import {
  DEMO_ORG_ID,
  PERMISSION_MODULES,
  SYSTEM_ROLES,
  permissionKey,
} from "@/lib/permissions";

describe("permissions catalogue", () => {
  it("includes core modules from Appendix C", () => {
    expect(PERMISSION_MODULES).toContain("projects");
    expect(PERMISSION_MODULES).toContain("procurement");
    expect(PERMISSION_MODULES).toContain("audit");
  });

  it("builds module.action keys", () => {
    expect(permissionKey("tasks", "edit")).toBe("tasks.edit");
  });

  it("lists five system roles", () => {
    expect(SYSTEM_ROLES).toHaveLength(5);
    expect(SYSTEM_ROLES).toContain("Admin");
  });

  it("exposes stable demo org id for local seed", () => {
    expect(DEMO_ORG_ID).toMatch(/^00000000-0000-4000-8000-/);
  });
});
