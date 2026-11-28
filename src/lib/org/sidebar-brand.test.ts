import { describe, expect, it } from "vitest";

import {
  DEFAULT_SIDEBAR_COLOR,
  resolveSidebarHex,
  sidebarBrandCssVars,
} from "@/lib/org/sidebar-brand";

describe("sidebarBrandCssVars", () => {
  it("defaults to brand teal hex", () => {
    expect(resolveSidebarHex(null)).toBe("#0f766e");
    expect(resolveSidebarHex(undefined)).toBe(DEFAULT_SIDEBAR_COLOR);
    expect(DEFAULT_SIDEBAR_COLOR).toBe("#0f766e");
  });

  it("accepts stored hex and legacy swatch ids", () => {
    expect(resolveSidebarHex("#1d4ed8")).toBe("#1d4ed8");
    expect(resolveSidebarHex("blue-700")).toBe("#1d4ed8");
  });

  it("emits light and dark sidebar tokens", () => {
    const v = sidebarBrandCssVars("#1d4ed8");
    expect(v.light["--sidebar-primary"]).toBe("#1d4ed8");
    expect(v.dark["--sidebar-primary"]).toBe("#1d4ed8");
  });
});