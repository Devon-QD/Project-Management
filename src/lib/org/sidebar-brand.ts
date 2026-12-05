import { normalizeHex } from "@/lib/color/hsv";
import { themeForStored } from "@/lib/org/themes";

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

/** CSS custom properties for light + dark sidebar theming. */
export function sidebarBrandCssVars(stored: string | null | undefined) {
  // A theme also sets the app's action colour; a custom (pre-theme) colour
  // only tints the sidebar, as before.
  const theme = themeForStored(stored);
  const hex = theme ? theme.sidebar : resolveSidebarHex(stored);
  const lightApp: Record<string, string> = theme
    ? { "--primary": theme.primary, "--ring": theme.primary, "--brand": theme.primary, "--chart-1": theme.primary }
    : {};
  const darkApp: Record<string, string> = theme
    ? { "--primary": theme.primaryDark, "--ring": theme.primaryDark, "--brand": theme.primaryDark, "--chart-1": theme.primaryDark }
    : {};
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