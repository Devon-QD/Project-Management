/**
 * Graphic indicators: rules such as "less than 0 → red circle", tried in
 * order, with an "otherwise" icon and "show the value too". Colours are the
 * app's status tokens (1.9.0), so they follow the theme and dark mode;
 * `ICON_HEX` is the light-theme colour for PDFs.
 */
import type { FieldType } from "@/lib/formula/fields";

export const INDICATOR_ICONS = [
  "circle-green",
  "circle-amber",
  "circle-red",
  "circle-blue",
  "circle-grey",
  "flag-green",
  "flag-amber",
  "flag-red",
  "flag-blue",
  "arrow-up",
  "arrow-right",
  "arrow-down",
  "check",
  "cross",
  "star-full",
  "star-half",
  "star-empty",
] as const;
export type IndicatorIcon = (typeof INDICATOR_ICONS)[number];

export const ICON_SETS: { key: string; label: string; icons: IndicatorIcon[] }[] = [
  { key: "rag", label: "Circles (RAG)", icons: ["circle-green", "circle-amber", "circle-red", "circle-blue", "circle-grey"] },
  { key: "flags", label: "Flags", icons: ["flag-green", "flag-amber", "flag-red", "flag-blue"] },
  { key: "arrows", label: "Arrows", icons: ["arrow-up", "arrow-right", "arrow-down"] },
  { key: "check", label: "Check and cross", icons: ["check", "cross"] },
  { key: "stars", label: "Stars", icons: ["star-full", "star-half", "star-empty"] },
];

export type IconTone = "green" | "amber" | "red" | "blue" | "grey";

export const ICON_TONE: Record<IndicatorIcon, IconTone> = {
  "circle-green": "green",
  "circle-amber": "amber",
  "circle-red": "red",
  "circle-blue": "blue",
  "circle-grey": "grey",
  "flag-green": "green",
  "flag-amber": "amber",
  "flag-red": "red",
  "flag-blue": "blue",
  "arrow-up": "green",
  "arrow-right": "amber",
  "arrow-down": "red",
  check: "green",
  cross: "red",
  "star-full": "amber",
  "star-half": "amber",
  "star-empty": "grey",
};

/** CSS colour per tone: the 1.9.0 status tokens, defined for every theme and dark mode. */
export const TONE_VAR: Record<IconTone, string> = {
  green: "var(--status-complete)",
  amber: "var(--status-at-risk)",
  red: "var(--status-delayed)",
  blue: "var(--status-on-track)",
  grey: "var(--status-not-started)",
};

/** The same colours as plain hex (light theme), for PDF reports. */
export const TONE_HEX: Record<IconTone, string> = {
  green: "#16a34a",
  amber: "#d97706",
  red: "#dc2626",
  blue: "#0284c7",
  grey: "#94a3b8",
};

export const ICON_LABEL: Record<IndicatorIcon, string> = {
  "circle-green": "Green circle",
  "circle-amber": "Amber circle",
  "circle-red": "Red circle",
  "circle-blue": "Blue circle",
  "circle-grey": "Grey circle",
  "flag-green": "Green flag",
  "flag-amber": "Amber flag",
  "flag-red": "Red flag",
  "flag-blue": "Blue flag",
  "arrow-up": "Up arrow",
  "arrow-right": "Sideways arrow",
  "arrow-down": "Down arrow",
  check: "Check",
  cross: "Cross",
  "star-full": "Star",
  "star-half": "Half star",
  "star-empty": "Empty star",
};

/** A one-character stand-in for CSV and plain text. */
export const ICON_GLYPH: Record<IndicatorIcon, string> = {
  "circle-green": "●",
  "circle-amber": "●",
  "circle-red": "●",
  "circle-blue": "●",
  "circle-grey": "○",
  "flag-green": "⚑",
  "flag-amber": "⚑",
  "flag-red": "⚑",
  "flag-blue": "⚑",
  "arrow-up": "↑",
  "arrow-right": "→",
  "arrow-down": "↓",
  check: "✓",
  cross: "✗",
  "star-full": "★",
  "star-half": "⯪",
  "star-empty": "☆",
};

export const INDICATOR_OPS = ["eq", "ne", "lt", "le", "gt", "ge", "contains", "not_contains", "empty", "not_empty"] as const;
export type IndicatorOp = (typeof INDICATOR_OPS)[number];

export const OP_LABEL: Record<IndicatorOp, string> = {
  eq: "equals",
  ne: "does not equal",
  lt: "is less than",
  le: "is less than or equal to",
  gt: "is greater than",
  ge: "is greater than or equal to",
  contains: "contains",
  not_contains: "does not contain",
  empty: "is empty",
  not_empty: "is not empty",
};

/** The tests that make sense for a field type. */
export function opsFor(type: FieldType): IndicatorOp[] {
  if (type === "text" || type === "list") return ["eq", "ne", "contains", "not_contains", "empty", "not_empty"];
  if (type === "flag") return ["eq", "ne"];
  return ["eq", "ne", "lt", "le", "gt", "ge", "empty", "not_empty"];
}

export type IndicatorRule = { op: IndicatorOp; value: string; icon: IndicatorIcon };

export type IndicatorSpec = {
  rules: IndicatorRule[];
  /** Icon when no rule matches; null = nothing. */
  otherwise: IndicatorIcon | null;
  /** Show the value next to the icon. */
  show_value: boolean;
};

export const MAX_INDICATOR_RULES = 10;

/** A computed value as it travels to the browser: dates as YYYY-MM-DD, errors as { e }. */
export type WireValue = number | string | boolean | null | { e: string };

export function isWireError(v: WireValue | undefined): v is { e: string } {
  return typeof v === "object" && v !== null;
}

function asNumber(s: string): number | null {
  const n = Number(s.trim().replace(/,/g, ""));
  return s.trim() !== "" && Number.isFinite(n) ? n : null;
}

function asFlag(s: string): boolean {
  return /^(yes|true|1|y|on)$/i.test(s.trim());
}

/**
 * The icon for a value, or null. Error cells get none. `today` is
 * YYYY-MM-DD; a date rule's value may be "today".
 */
export function pickIndicator(
  spec: IndicatorSpec | null | undefined,
  type: FieldType,
  value: WireValue | undefined,
  today: string
): IndicatorIcon | null {
  if (!spec) return null;
  if (isWireError(value)) return null;
  const v = value ?? null;
  for (const r of spec.rules) {
    if (ruleMatches(r, type, v, today)) return r.icon;
  }
  return spec.otherwise ?? null;
}

function ruleMatches(
  r: IndicatorRule,
  type: FieldType,
  v: number | string | boolean | null,
  today: string
): boolean {
  const empty = v === null || v === "";
  if (r.op === "empty") return empty;
  if (r.op === "not_empty") return !empty;
  if (type === "flag") {
    const flag = v === true || (typeof v === "string" && asFlag(v)) || (typeof v === "number" && v !== 0);
    const want = asFlag(r.value);
    return r.op === "ne" ? flag !== want : flag === want;
  }
  if (empty) return r.op === "ne" || r.op === "not_contains";
  let cmp: number;
  if (type === "number" || type === "cost") {
    const x = typeof v === "number" ? v : asNumber(String(v));
    const y = asNumber(r.value);
    if (x == null || y == null) return false;
    cmp = Math.sign(x - y);
  } else if (type === "date") {
    const y = r.value.trim().toLowerCase() === "today" ? today : r.value.trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(y)) return false;
    const x = String(v).slice(0, 10);
    cmp = x < y ? -1 : x > y ? 1 : 0;
  } else {
    const x = String(v).toLowerCase();
    const y = r.value.trim().toLowerCase();
    if (r.op === "contains") return x.includes(y);
    if (r.op === "not_contains") return !x.includes(y);
    cmp = x < y ? -1 : x > y ? 1 : 0;
  }
  switch (r.op) {
    case "eq":
      return cmp === 0;
    case "ne":
      return cmp !== 0;
    case "lt":
      return cmp < 0;
    case "le":
      return cmp <= 0;
    case "gt":
      return cmp > 0;
    case "ge":
      return cmp >= 0;
    default:
      return false;
  }
}

/** Plain words for a rule: "less than 0 → Red circle". */
export function describeRule(r: IndicatorRule): string {
  const value = r.op === "empty" || r.op === "not_empty" ? "" : ` ${r.value}`;
  return `${OP_LABEL[r.op]}${value} → ${ICON_LABEL[r.icon]}`;
}

/**
 * Read stored indicator JSON forgivingly: unknown icons and ops are
 * dropped, so a bad row never breaks a page.
 */
export function parseIndicators(raw: unknown): IndicatorSpec | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const icons = new Set<string>(INDICATOR_ICONS);
  const ops = new Set<string>(INDICATOR_OPS);
  const rules = Array.isArray(r.rules)
    ? r.rules
        .filter(
          (x): x is IndicatorRule =>
            Boolean(x) &&
            typeof x === "object" &&
            ops.has((x as IndicatorRule).op) &&
            icons.has((x as IndicatorRule).icon)
        )
        .slice(0, MAX_INDICATOR_RULES)
        .map((x) => ({ op: x.op, value: String(x.value ?? "").slice(0, 100), icon: x.icon }))
    : [];
  const otherwise = typeof r.otherwise === "string" && icons.has(r.otherwise) ? (r.otherwise as IndicatorIcon) : null;
  if (!rules.length && !otherwise) return null;
  return { rules, otherwise, show_value: r.show_value === true };
}
