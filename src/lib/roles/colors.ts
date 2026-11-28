import type { SystemRoleName } from "@/lib/permissions";

export type RoleColor = {
  /** Solid badge background; white initials on it meet WCAG AA (≥ 4.5:1). */
  bg: string;
  fg: string;
  label: string;
};

/**
 * One color per system role. Solid mid-dark tones keep white initials ≥ 4.5:1
 * on both the light and the grey dark theme, and stay clear of the teal
 * primary (#0f766e) so a role badge never reads as a primary action.
 */
export const ROLE_COLORS: Record<SystemRoleName, RoleColor> = {
  Admin: { bg: "#be123c", fg: "#ffffff", label: "Crimson" },
  "Project Manager": { bg: "#1d4ed8", fg: "#ffffff", label: "Blue" },
  "Procurement Officer": { bg: "#6d28d9", fg: "#ffffff", label: "Violet" },
  "Site Staff": { bg: "#b45309", fg: "#ffffff", label: "Amber" },
  Viewer: { bg: "#475569", fg: "#ffffff", label: "Slate" },
};

/** Custom or unknown roles. */
export const FALLBACK_ROLE_COLOR: RoleColor = {
  bg: "#57534e",
  fg: "#ffffff",
  label: "Stone",
};

export function roleColor(roleName: string | null | undefined): RoleColor {
  if (!roleName) return FALLBACK_ROLE_COLOR;
  return (
    (ROLE_COLORS as Record<string, RoleColor>)[roleName.trim()] ??
    FALLBACK_ROLE_COLOR
  );
}

export function userInitials(name: string | null | undefined) {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[parts.length - 1]![0] ?? ""}`.toUpperCase();
}

function channel(c: number) {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string) {
  const h = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  return 0.2126 * channel(r!) + 0.7152 * channel(g!) + 0.0722 * channel(b!);
}

export function contrastRatio(a: string, b: string) {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort(
    (x, y) => y - x
  );
  return (hi! + 0.05) / (lo! + 0.05);
}
