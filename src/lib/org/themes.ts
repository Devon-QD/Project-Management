import { normalizeHex } from "@/lib/color/hsv";

/**
 * The organisation themes offered in Settings → Organization.
 *
 * `sidebar` tints the frosted sidebar glass (and is the value stored in
 * `org_settings.sidebar_color`); `primary` drives buttons, links, focus
 * rings, the active tab and progress bars. Every `primary` keeps its
 * button text (white unless `primaryForeground` says otherwise) at 4.5:1
 * or more, and reads at 4.5:1 or more as link text on the light canvas,
 * panels and cards (src/lib/org/themes.test.ts). Older orgs may hold
 * another hex from the retired colour picker: that still works as a
 * custom sidebar colour.
 *
 * The neutral surfaces (canvas, panels, cards, text) come from globals.css
 * and are the same under every theme.
 */
export type OrgTheme = {
  id: string;
  name: string;
  description: string;
  sidebar: string;
  primary: string;
  /** Primary in dark mode, a touch lighter so it reads on near-black. */
  primaryDark: string;
  /** Button text on `primary`; white when unset. */
  primaryForeground?: string;
  /** Button text on `primaryDark`; white when unset. */
  primaryForegroundDark?: string;
  /**
   * The theme's accent when `primary` had to be deepened for contrast:
   * the brand mark, chart colour and Gantt glow. Defaults to `primary`.
   */
  accent?: string;
  accentDark?: string;
  /**
   * "glass" (default): the tinted frosted rail with white text.
   * "soft": a neutral rail in the canvas colour with dark text in light
   * mode (`sidebar` light, `sidebarDark` dark).
   */
  rail?: "glass" | "soft";
  /** Soft rail colour in dark mode. */
  sidebarDark?: string;
  /** Other stored values that mean this theme (old defaults, swatch ids). */
  aliases?: string[];
};

export const ORG_THEMES: readonly OrgTheme[] = [
  {
    id: "teal",
    name: "Deep teal",
    description: "Calm and familiar. The EdgeProjects default.",
    sidebar: "#184a50",
    primary: "#0f766e",
    primaryDark: "#0f8a80",
    aliases: ["#0f766e", "teal-700"],
  },
  {
    id: "ocean",
    name: "Ocean",
    description: "Clear corporate blue.",
    sidebar: "#1e3a5f",
    primary: "#1d4ed8",
    primaryDark: "#2f5fe0",
  },
  {
    id: "violet",
    name: "Edge violet",
    description: "The EdgeProjects brand colour.",
    sidebar: "#2e2766",
    primary: "#5b3cf0",
    primaryDark: "#6d52f2",
  },
  {
    id: "forest",
    name: "Forest",
    description: "Deep green, earthy and steady.",
    sidebar: "#1f4a36",
    primary: "#166534",
    primaryDark: "#1d7a41",
  },
  {
    id: "graphite",
    name: "Graphite",
    description: "Neutral slate that lets the data lead.",
    sidebar: "#2a3240",
    primary: "#334155",
    primaryDark: "#475569",
  },
  {
    id: "copper",
    name: "Copper",
    description: "Warm site tones, like brick and rust.",
    sidebar: "#4a2e1b",
    primary: "#9a3412",
    primaryDark: "#b4441b",
  },
  {
    id: "amber",
    name: "Amber",
    description: "Soft Workstation: a light neutral rail with warm amber.",
    sidebar: "#f6f7f9",
    sidebarDark: "#12141a",
    rail: "soft",
    // White text on #d97706 is only 3.2:1. Buttons and links use a deep
    // amber (amber-700, a touch darker) so white text and link text stay
    // AA; #d97706 stays the accent for the brand mark, charts and glow.
    primary: "#b15109",
    accent: "#d97706",
    // Dark mode keeps #f59e0b and puts near-black text on its buttons.
    primaryDark: "#f59e0b",
    primaryForegroundDark: "#111827",
    accentDark: "#f59e0b",
  },
];

export const DEFAULT_THEME_ID = "teal";

/** The theme a stored sidebar value belongs to, or null for a custom colour. */
export function themeForStored(stored: string | null | undefined): OrgTheme | null {
  const raw = stored?.trim();
  if (!raw) return ORG_THEMES.find((t) => t.id === DEFAULT_THEME_ID) ?? null;
  const hex = normalizeHex(raw);
  return (
    ORG_THEMES.find(
      (t) =>
        t.id === raw ||
        (hex && t.sidebar === hex) ||
        t.aliases?.some((a) => a === raw || (hex && a === hex))
    ) ?? null
  );
}

export function themeById(id: string): OrgTheme | null {
  return ORG_THEMES.find((t) => t.id === id) ?? null;
}
