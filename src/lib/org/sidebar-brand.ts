import { normalizeHex } from "@/lib/color/hsv";
import { themeForStored, type OrgTheme } from "@/lib/org/themes";

/** Legacy swatch ids still stored for some orgs — resolved to hex at read time. */
type LegacySwatch = { id: string; hex: string };

const LEGACY_SWATCHES: LegacySwatch[] = [
  { id: "teal-700", hex: "#0f766e" },
  { id: "blue-700", hex: "#1d4ed8" },
];

export const DEFAULT_SIDEBAR_COLOR = "#0f766e";

/** @deprecated Use DEFAULT_SIDEBAR_COLOR — kept for older tests/migrations. */
export const DEFAULT_SIDEBAR_BRAND_ID = "teal-700";

export function resolveSidebarHex(stored: string | null | undefined): string {
  if (!stored?.trim()) return DEFAULT_SIDEBAR_COLOR;
  const hex = normalizeHex(stored);
  if (hex) return hex;
  const legacy = LEGACY_SWATCHES.find((s) => s.id === stored);
  return legacy?.hex ?? DEFAULT_SIDEBAR_COLOR;
}

function mixHex(hex: string, pct: number, toward: "#000000" | "#ffffff") {
  const n = hex.replace("#", "");
  const r = parseInt(n.slice(0, 2), 16);
  const g = parseInt(n.slice(2, 4), 16);
  const b = parseInt(n.slice(4, 6), 16);
  const t = toward === "#000000" ? 0 : 255;
  const f = (c: number) => Math.round(c + (t - c) * pct);
  const h = (v: number) => v.toString(16).padStart(2, "0");
  return `#${h(f(r))}${h(f(g))}${h(f(b))}`;
}

export type BrandCssVars = {
  light: Record<string, string>;
  dark: Record<string, string>;
};

/** CSS custom properties for light + dark sidebar theming. */
export function sidebarBrandCssVars(stored: string | null | undefined): BrandCssVars {
  // A theme also sets the app's action colour; a custom (pre-theme) colour
  // only tints the sidebar, as before.
  const theme = themeForStored(stored);
  const hex = theme ? theme.sidebar : resolveSidebarHex(stored);
  const lightApp: Record<string, string> = theme
    ? {
        "--primary": theme.primary,
        "--primary-foreground": theme.primaryForeground ?? "#ffffff",
        "--ring": theme.primary,
        "--brand": theme.accent ?? theme.primary,
        "--chart-1": theme.accent ?? theme.primary,
      }
    : {};
  const darkApp: Record<string, string> = theme
    ? {
        "--primary": theme.primaryDark,
        "--primary-foreground": theme.primaryForegroundDark ?? "#ffffff",
        "--ring": theme.primaryDark,
        "--brand": theme.accentDark ?? theme.primaryDark,
        "--chart-1": theme.accentDark ?? theme.primaryDark,
      }
    : {};
  if (theme?.rail === "soft") return softRailCssVars(theme, lightApp, darkApp);
  const deep = mixHex(hex, 0.22, "#000000");
  const darker = mixHex(hex, 0.45, "#000000");
  const accent = `color-mix(in srgb, ${hex} 36%, #18181b)`;
  const darkBase = mixHex(hex, 0.68, "#000000");
  return {
    light: {
      "--sidebar": deep,
      "--sidebar-foreground": "#ffffff",
      "--sidebar-primary": hex,
      "--sidebar-primary-foreground": "#ffffff",
      "--sidebar-accent": `rgba(255, 255, 255, 0.14)`,
      "--sidebar-accent-foreground": "#ffffff",
      "--sidebar-border": "rgba(255, 255, 255, 0.18)",
      "--sidebar-ring": mixHex(hex, 0.45, "#ffffff"),
      "--org-sidebar-gradient-top": hex,
      "--org-sidebar-gradient-bottom": deep,
      "--org-sidebar-logo-bg": "#ffffff",
      "--org-sidebar-logo-fg": hex,
      "--org-sidebar-active-fg": deep,
      "--org-sidebar-glow": hex,
      ...lightApp,
    },
    dark: {
      "--sidebar": darkBase,
      "--sidebar-foreground": "#fafafa",
      "--sidebar-primary": hex,
      "--sidebar-primary-foreground": "#fafafa",
      "--sidebar-accent": accent,
      "--sidebar-accent-foreground": "#fafafa",
      "--sidebar-border": `color-mix(in srgb, ${hex} 28%, #3f3f46)`,
      "--sidebar-ring": mixHex(hex, 0.35, "#ffffff"),
      "--org-sidebar-gradient-top": mixHex(hex, 0.35, "#000000"),
      "--org-sidebar-gradient-bottom": darker,
      "--org-sidebar-logo-bg": hex,
      "--org-sidebar-logo-fg": "#fafafa",
      "--org-sidebar-active-fg": "#fafafa",
      "--org-sidebar-glow": hex,
      "--org-sidebar-active-bg": accent,
      ...darkApp,
    },
  };
}

/**
 * Soft rail (the Amber theme): a neutral rail in the canvas colour, dark
 * text in light mode, an accent-tinted active item. The rail's own rules
 * live under `.pm-sidebar--soft` in sidebar.css.
 */
function softRailCssVars(
  theme: OrgTheme,
  lightApp: Record<string, string>,
  darkApp: Record<string, string>
): BrandCssVars {
  const accent = theme.accent ?? theme.primary;
  const accentDark = theme.accentDark ?? theme.primaryDark;
  const railDark = theme.sidebarDark ?? "#12141a";
  return {
    light: {
      "--sidebar": theme.sidebar,
      "--sidebar-foreground": "#111827",
      "--sidebar-primary": accent,
      "--sidebar-primary-foreground": "#111827",
      "--sidebar-accent": "rgba(15, 23, 42, 0.06)",
      "--sidebar-accent-foreground": "#111827",
      "--sidebar-border": "rgba(15, 23, 42, 0.08)",
      "--sidebar-ring": theme.primary,
      "--org-sidebar-gradient-top": theme.sidebar,
      "--org-sidebar-gradient-bottom": theme.sidebar,
      "--org-sidebar-logo-bg": "#ffffff",
      "--org-sidebar-logo-fg": accent,
      "--org-sidebar-active-fg": "#111827",
      "--org-sidebar-glow": "transparent",
      ...lightApp,
    },
    dark: {
      "--sidebar": railDark,
      "--sidebar-foreground": "#f3f4f6",
      "--sidebar-primary": accentDark,
      "--sidebar-primary-foreground": "#111827",
      "--sidebar-accent": "rgba(245, 158, 11, 0.12)",
      "--sidebar-accent-foreground": "#f3f4f6",
      "--sidebar-border": "rgba(255, 255, 255, 0.07)",
      "--sidebar-ring": accentDark,
      "--org-sidebar-gradient-top": railDark,
      "--org-sidebar-gradient-bottom": railDark,
      "--org-sidebar-logo-bg": "#191c24",
      "--org-sidebar-logo-fg": accentDark,
      "--org-sidebar-active-fg": "#f3f4f6",
      "--org-sidebar-glow": "transparent",
      "--org-sidebar-active-bg": "rgba(245, 158, 11, 0.12)",
      ...darkApp,
    },
  };
}

/** True when the stored theme uses the soft neutral rail (Amber). */
export function isSoftRail(stored: string | null | undefined): boolean {
  return themeForStored(stored)?.rail === "soft";
}
