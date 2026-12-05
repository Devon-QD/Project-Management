import { describe, expect, it } from "vitest";

import { isSoftRail, sidebarBrandCssVars } from "@/lib/org/sidebar-brand";
import { DEFAULT_THEME_ID, ORG_THEMES, themeById, themeForStored } from "@/lib/org/themes";
import { contrastRatio } from "@/lib/roles/colors";
import { SOFT_DARK, SOFT_LIGHT, mixSrgb } from "@/lib/theme/soft-palette";

const WHITE = "#ffffff";
const AA = 4.5;

describe("organisation themes", () => {
  it("keeps the six original themes, in order, and adds Amber", () => {
    expect(ORG_THEMES.map((t) => t.id)).toEqual([
      "teal",
      "ocean",
      "violet",
      "forest",
      "graphite",
      "copper",
      "amber",
    ]);
    expect(DEFAULT_THEME_ID).toBe("teal");
    expect(themeForStored(null)?.id).toBe("teal");
  });

  it("gives every theme a unique stored sidebar value that maps back to it", () => {
    const stored = ORG_THEMES.map((t) => t.sidebar);
    expect(new Set(stored).size).toBe(stored.length);
    for (const t of ORG_THEMES) {
      expect(t.sidebar).toMatch(/^#[0-9a-f]{6}$/);
      expect(themeForStored(t.sidebar)?.id).toBe(t.id);
      expect(themeForStored(t.sidebar.toUpperCase())?.id).toBe(t.id);
      expect(themeById(t.id)).toBe(t);
    }
  });

  it("keeps the original theme colours", () => {
    expect(themeById("teal")).toMatchObject({ sidebar: "#184a50", primary: "#0f766e", primaryDark: "#0f8a80" });
    expect(themeById("copper")).toMatchObject({ sidebar: "#4a2e1b", primary: "#9a3412", primaryDark: "#b4441b" });
    for (const t of ORG_THEMES.slice(0, 6)) {
      expect(t.rail ?? "glass").toBe("glass");
      expect(t.primaryForeground).toBeUndefined();
      expect(t.primaryForegroundDark).toBeUndefined();
    }
  });

  it("defines Amber as the soft workstation theme", () => {
    const amber = themeById("amber")!;
    expect(amber.rail).toBe("soft");
    expect(amber.sidebar).toBe("#f6f7f9");
    expect(amber.sidebarDark).toBe("#12141a");
    expect(amber.accent).toBe("#d97706");
    expect(amber.primaryDark).toBe("#f59e0b");
    expect(amber.accentDark).toBe("#f59e0b");
    // White on the amber accent is only ~3.2:1, which is why fills deepen.
    expect(contrastRatio(WHITE, amber.accent!)).toBeLessThan(AA);
  });

  describe.each(ORG_THEMES.map((t) => [t.name, t] as const))("%s contrast", (_, t) => {
    const fg = t.primaryForeground ?? WHITE;
    const fgDark = t.primaryForegroundDark ?? WHITE;

    it("keeps button text AA on primary (light)", () => {
      expect(contrastRatio(fg, t.primary)).toBeGreaterThanOrEqual(AA);
      // button.css lays light primary buttons at 94% over the page.
      for (const bg of [SOFT_LIGHT.canvas, SOFT_LIGHT.elevated, SOFT_LIGHT.surface]) {
        expect(contrastRatio(fg, mixSrgb(t.primary, bg, 0.94))).toBeGreaterThanOrEqual(AA);
      }
    });

    it("keeps primary link text AA on the light canvas, panels and cards", () => {
      for (const bg of [SOFT_LIGHT.canvas, SOFT_LIGHT.elevated, SOFT_LIGHT.surface]) {
        expect(contrastRatio(t.primary, bg)).toBeGreaterThanOrEqual(AA);
      }
    });

    it("keeps button text AA on primary (dark)", () => {
      // button.css lays dark primary buttons at 76% over the page.
      for (const bg of [SOFT_DARK.canvas, SOFT_DARK.elevated]) {
        expect(contrastRatio(fgDark, mixSrgb(t.primaryDark, bg, 0.76))).toBeGreaterThanOrEqual(AA);
      }
    });
  });

  it("puts near-black text on Amber's dark-mode fills", () => {
    const amber = themeById("amber")!;
    expect(amber.primaryForegroundDark).toBe("#111827");
    expect(contrastRatio(amber.primaryForegroundDark!, amber.primaryDark)).toBeGreaterThanOrEqual(7);
    expect(contrastRatio(amber.primaryDark, SOFT_DARK.elevated)).toBeGreaterThanOrEqual(AA);
  });
});

describe("theme CSS variables", () => {
  it("drives --primary from the theme and keeps white text on glass themes", () => {
    const v = sidebarBrandCssVars("#184a50");
    expect(v.light["--primary"]).toBe("#0f766e");
    expect(v.light["--primary-foreground"]).toBe(WHITE);
    expect(v.dark["--primary"]).toBe("#0f8a80");
    expect(v.dark["--primary-foreground"]).toBe(WHITE);
    expect(v.light["--sidebar-foreground"]).toBe(WHITE);
    expect(isSoftRail("#184a50")).toBe(false);
  });

  it("gives Amber a soft neutral rail with dark text in light mode", () => {
    const amber = themeById("amber")!;
    const v = sidebarBrandCssVars(amber.sidebar);
    expect(isSoftRail(amber.sidebar)).toBe(true);
    expect(v.light["--sidebar"]).toBe("#f6f7f9");
    expect(v.light["--sidebar-foreground"]).toBe("#111827");
    expect(v.dark["--sidebar"]).toBe("#12141a");
    expect(v.light["--primary"]).toBe(amber.primary);
    expect(v.light["--brand"]).toBe("#d97706");
    expect(v.dark["--primary"]).toBe("#f59e0b");
    expect(v.dark["--primary-foreground"]).toBe("#111827");
    expect(
      contrastRatio(v.light["--sidebar-foreground"]!, v.light["--sidebar"]!)
    ).toBeGreaterThanOrEqual(7);
    expect(
      contrastRatio(v.dark["--sidebar-foreground"]!, v.dark["--sidebar"]!)
    ).toBeGreaterThanOrEqual(7);
  });

  it("leaves a custom colour from the old picker tinting only the sidebar", () => {
    const v = sidebarBrandCssVars("#123456");
    expect(v.light["--primary"]).toBeUndefined();
    expect(v.light["--sidebar-primary"]).toBe("#123456");
  });
});
