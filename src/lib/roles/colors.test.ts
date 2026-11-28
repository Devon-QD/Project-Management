import { describe, expect, it } from "vitest";

import { SYSTEM_ROLES } from "@/lib/permissions";
import { ROLE_PERMISSION_MATRIX } from "@/lib/permissions/matrix";
import {
  FALLBACK_ROLE_COLOR,
  ROLE_COLORS,
  contrastRatio,
  roleColor,
  userInitials,
} from "@/lib/roles/colors";

const PRIMARY = "#0f766e";

describe("role colors", () => {
  it("covers every role in the permission matrix", () => {
    for (const role of [...SYSTEM_ROLES, ...Object.keys(ROLE_PERMISSION_MATRIX)]) {
      expect(ROLE_COLORS).toHaveProperty(role);
    }
  });

  it("uses distinct colors, none equal to the primary", () => {
    const bgs = [...Object.values(ROLE_COLORS), FALLBACK_ROLE_COLOR].map((c) =>
      c.bg.toLowerCase()
    );
    expect(new Set(bgs).size).toBe(bgs.length);
    expect(bgs).not.toContain(PRIMARY);
  });

  it("keeps initials at WCAG AA contrast", () => {
    for (const c of [...Object.values(ROLE_COLORS), FALLBACK_ROLE_COLOR]) {
      expect(contrastRatio(c.fg, c.bg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("falls back for unknown roles", () => {
    expect(roleColor("Custom QA")).toBe(FALLBACK_ROLE_COLOR);
    expect(roleColor(undefined)).toBe(FALLBACK_ROLE_COLOR);
    expect(roleColor(" Admin ")).toBe(ROLE_COLORS.Admin);
  });

  it("derives initials", () => {
    expect(userInitials("Devon Ali Mohammed")).toBe("DM");
    expect(userInitials("devon")).toBe("DE");
    expect(userInitials("  ")).toBe("?");
  });
});
