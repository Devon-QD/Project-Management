/**
 * Soft themes (1.9.0): the semantic colour tokens in src/app/globals.css,
 * as data, so tests can check them against the owner's palette and WCAG.
 * globals.css is the source of truth; soft-palette.test.ts keeps the two
 * in step.
 */
export type SoftPalette = {
  canvas: string;
  surface: string;
  elevated: string;
  input: string;
  textPrimary: string;
  textSecondary: string;
  statusOnTrack: string;
  statusAtRisk: string;
  statusBlocked: string;
  statusPresence: string;
};

export const SOFT_LIGHT: SoftPalette = {
  canvas: "#f6f7f9",
  surface: "#eef0f4",
  elevated: "#ffffff",
  input: "#eef0f4",
  textPrimary: "#111827",
  textSecondary: "#4b5563",
  statusOnTrack: "#0284c7",
  statusAtRisk: "#d97706",
  statusBlocked: "#e11d48",
  statusPresence: "#059669",
};

export const SOFT_DARK: SoftPalette = {
  canvas: "#12141a",
  surface: "#212530",
  elevated: "#191c24",
  input: "#212530",
  textPrimary: "#f3f4f6",
  textSecondary: "#9ca3af",
  statusOnTrack: "#38bdf8",
  statusAtRisk: "#fbbf24",
  statusBlocked: "#fb7185",
  statusPresence: "#34d399",
};

/** Largest tint (bg-health-x/NN) a pill may use and keep AA text. */
export const MAX_PILL_TINT = 0.15;

/** `color-mix(in srgb, a p, b)` for opaque #rrggbb colours. */
export function mixSrgb(a: string, b: string, weightA: number): string {
  const ch = (hex: string, i: number) => parseInt(hex.replace("#", "").slice(i, i + 2), 16);
  let out = "#";
  for (const i of [0, 2, 4]) {
    const v = Math.round(ch(a, i) * weightA + ch(b, i) * (1 - weightA));
    out += v.toString(16).padStart(2, "0");
  }
  return out;
}
