import { describe, expect, it } from "vitest";

import { PERMISSION_MODULES } from "@/lib/permissions";
import {
  PERMISSION_CATALOGUE,
  allPermissionKeys,
} from "@/lib/permissions/catalogue";
import { ROLE_PERMISSION_MATRIX } from "@/lib/permissions/matrix";

describe("permission catalogue", () => {
  it("has unique keys and module ids", () => {
    const ids = PERMISSION_CATALOGUE.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    const keys = allPermissionKeys();
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.length).toBeGreaterThan(80);
  });

  it("covers every PERMISSION_MODULES entry", () => {
    for (const mod of PERMISSION_MODULES) {
      expect(PERMISSION_CATALOGUE.some((m) => m.id === mod)).toBe(true);
    }
  });

  it("Admin default matrix matches the catalogue", () => {
    const admin = new Set(ROLE_PERMISSION_MATRIX.Admin.map((p) => p.key));
    for (const key of allPermissionKeys()) {
      expect(admin.has(key)).toBe(true);
    }
  });

  it("exposes schedule.import and schedule.export in the Schedule module", () => {
    const schedule = PERMISSION_CATALOGUE.find((m) => m.id === "schedule");
    expect(schedule?.keys.map((k) => k.key)).toEqual(
      expect.arrayContaining(["schedule.import", "schedule.export"])
    );
  });
});
