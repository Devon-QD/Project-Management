/**
 * How a custom field value reads on screen, in print, CSV and PDF: text,
 * the indicator icon (if any rule picks one), and #ERROR with its reason.
 * Pure, so the Gantt, the drawer, the portfolio and reports agree.
 */
import { fieldTypeOf, type CustomFieldDef } from "@/lib/formula/fields";
import {
  INDICATOR_OPS,
  isWireError,
  parseIndicators,
  pickIndicator,
  type IndicatorIcon,
  type IndicatorOp,
  type WireValue,
} from "@/lib/formula/indicators";
import { formatNumber } from "@/lib/formula/values";
import { formatDayMonth, formatMoney } from "@/lib/format";

export const ERROR_TEXT = "#ERROR";

export function formatFieldValue(def: CustomFieldDef, v: WireValue | undefined): string {
  if (v === undefined || v === null || v === "") return "";
  if (isWireError(v)) return ERROR_TEXT;
  const type = fieldTypeOf(def);
  switch (type) {
    case "number": {
      const n = typeof v === "number" ? v : Number(v);
      if (!Number.isFinite(n)) return String(v);
      if (def.decimals != null) {
        return n.toLocaleString("en", { minimumFractionDigits: def.decimals, maximumFractionDigits: def.decimals });
      }
      return Number.isInteger(n) ? n.toLocaleString("en") : formatNumber(Math.round(n * 100) / 100);
    }
    case "cost": {
      const n = typeof v === "number" ? v : Number(v);
      if (!Number.isFinite(n)) return String(v);
      return formatMoney(def.decimals != null ? Number(n.toFixed(def.decimals)) : n);
    }
    case "date":
      return formatDayMonth(String(v));
    case "flag":
      return v === true || v === "1" || v === "Yes" ? "Yes" : "No";
    default:
      return String(v);
  }
}

export type FieldCellView = {
  text: string;
  icon: IndicatorIcon | null;
  /** The reason for #ERROR, shown on hover. */
  error: string | null;
  /** Draw the text (no icon, or the field says "show value too"). */
  showText: boolean;
};

export function fieldCellView(def: CustomFieldDef, v: WireValue | undefined, today: string): FieldCellView {
  const spec = parseIndicators(def.indicators);
  if (isWireError(v)) return { text: ERROR_TEXT, icon: null, error: v.e, showText: true };
  const icon = pickIndicator(spec, fieldTypeOf(def), v, today);
  const text = formatFieldValue(def, v);
  return { text, icon, error: null, showText: !icon || Boolean(spec?.show_value) };
}

/**
 * Sort key: numbers, dates (YYYY-MM-DD sorts as text), Yes before No;
 * empty and #ERROR last whichever way the sort runs.
 */
export function fieldSortValue(def: CustomFieldDef, v: WireValue | undefined): number | string | null {
  if (v === undefined || v === null || v === "" || isWireError(v)) return null;
  const type = fieldTypeOf(def);
  if (type === "number" || type === "cost") {
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) ? n : null;
  }
  if (type === "flag") return v === true ? 1 : 0;
  return String(v).toLowerCase();
}

export function compareSortValues(a: number | string | null, b: number | string | null, dir: "asc" | "desc"): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  const c = typeof a === "number" && typeof b === "number" ? a - b : String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
  return dir === "asc" ? c : -c;
}

/**
 * Does a value pass a Gantt field filter? The comparisons are the
 * indicator rule tests; "icon" = shows that icon; "error" = shows #ERROR.
 */
export function fieldFilterMatches(
  def: CustomFieldDef,
  v: WireValue | undefined,
  f: { op: string; value: string },
  today: string
): boolean {
  if (f.op === "error") return isWireError(v);
  if (f.op === "icon") return fieldCellView(def, v, today).icon === f.value;
  if (isWireError(v)) return false;
  if (!(INDICATOR_OPS as readonly string[]).includes(f.op)) return true;
  const rule = { op: f.op as IndicatorOp, value: f.value, icon: "check" as const };
  return pickIndicator({ rules: [rule], otherwise: null, show_value: false }, fieldTypeOf(def), v, today) === "check";
}

/** The value as stored for an entered field (the drawer's inputs → task.custom_fields). */
export function storedText(def: CustomFieldDef, raw: string | boolean): string {
  const type = fieldTypeOf(def);
  if (type === "flag") return raw === true || raw === "1" || raw === "Yes" ? "1" : "0";
  return String(raw).trim();
}
