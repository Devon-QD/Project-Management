/**
 * Format(value, "pattern") for formulas: the VBA patterns schedulers use.
 * Numbers: 0 # , . % and literal text ("0.0 days", "#,##0", "0%").
 * Dates: d dd ddd dddd m mm mmm mmmm yy yyyy ("dd/mm/yyyy", "d mmm").
 * Named: General Number, Currency, Fixed, Standard, Percent, Short Date,
 * Medium Date, Long Date, Yes/No, True/False, On/Off.
 */
import { FDate, formatDate, toText, type FValue } from "@/lib/formula/values";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function pad(n: number, w: number) {
  return String(n).padStart(w, "0");
}

function formatDatePattern(d: FDate, fmt: string): string {
  const dt = new Date(d.day * 86_400_000);
  const day = dt.getUTCDate();
  const month = dt.getUTCMonth();
  const year = dt.getUTCFullYear();
  const wd = dt.getUTCDay();
  return fmt.replace(/dddd|ddd|dd|d|mmmm|mmm|mm|m|yyyy|yy/gi, (tok) => {
    switch (tok.toLowerCase()) {
      case "dddd":
        return DAYS[wd]!;
      case "ddd":
        return DAYS[wd]!.slice(0, 3);
      case "dd":
        return pad(day, 2);
      case "d":
        return String(day);
      case "mmmm":
        return MONTHS[month]!;
      case "mmm":
        return MONTHS[month]!.slice(0, 3);
      case "mm":
        return pad(month + 1, 2);
      case "m":
        return String(month + 1);
      case "yyyy":
        return String(year);
      default:
        return pad(year % 100, 2);
    }
  });
}

/** Banker's rounding to `digits` places, as VBA's Round. */
export function roundHalfEven(n: number, digits = 0): number {
  const f = 10 ** digits;
  const x = n * f;
  const r = Math.round(x);
  const diff = Math.abs(x % 1);
  // Exactly half (within float noise): go to the even neighbour.
  if (Math.abs(diff - 0.5) < 1e-9) {
    const down = Math.floor(x);
    return (down % 2 === 0 ? down : down + 1) / f;
  }
  return r / f;
}

function groupThousands(intPart: string) {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function formatNumberPattern(n: number, fmt: string): string {
  // Sections "pos;neg;zero": use the negative section for negatives.
  const sections = fmt.split(";");
  let pattern = sections[0]!;
  let value = n;
  if (n < 0 && sections[1]) {
    pattern = sections[1];
    value = -n;
  } else if (n === 0 && sections[2]) {
    pattern = sections[2];
  }
  const m = /[0#][0#,]*(\.[0#]+)?/.exec(pattern);
  if (!m) return pattern;
  const spec = m[0];
  const pct = pattern.includes("%");
  if (pct) value *= 100;
  const decimals = spec.includes(".") ? spec.split(".")[1]!.length : 0;
  const minDecimals = spec.includes(".") ? (spec.split(".")[1]!.match(/0/g) ?? []).length : 0;
  const grouped = spec.split(".")[0]!.includes(",");
  const minInt = (spec.split(".")[0]!.match(/0/g) ?? []).length;
  const neg = value < 0;
  const abs = Math.abs(value);
  let text = roundHalfEven(abs, decimals).toFixed(decimals);
  let [ip, fp = ""] = text.split(".");
  if (fp) {
    fp = fp.replace(/0+$/, "");
    while (fp.length < minDecimals) fp += "0";
  }
  ip = ip!.replace(/^0+/, "");
  while (ip.length < minInt) ip = `0${ip}`;
  if (grouped) ip = groupThousands(ip);
  text = fp ? `${ip || "0"}.${fp}` : ip || (minInt ? "0" : "");
  if (!text) text = "0";
  const body = pattern.slice(0, m.index) + text + pattern.slice(m.index + spec.length);
  return (neg ? "-" : "") + body.replace(/"([^"]*)"/g, "$1");
}

export function formatValue(v: FValue, fmtRaw: string): string {
  const fmt = fmtRaw.trim();
  const named = fmt.toLowerCase();
  if (v === null) return "";
  if (named === "yes/no") return truthy(v) ? "Yes" : "No";
  if (named === "true/false") return truthy(v) ? "True" : "False";
  if (named === "on/off") return truthy(v) ? "On" : "Off";
  if (v instanceof FDate) {
    if (named === "short date") return formatDatePattern(v, "dd/mm/yyyy");
    if (named === "medium date") return formatDatePattern(v, "d mmm yy");
    if (named === "long date" || named === "general date") return formatDatePattern(v, "dddd, d mmmm yyyy");
    if (!fmt) return formatDate(v);
    return formatDatePattern(v, fmt);
  }
  if (typeof v === "number") {
    switch (named) {
      case "":
      case "general number":
        return toText(v);
      case "currency":
        return v < 0 ? `-$${formatNumberPattern(-v, "#,##0.00")}` : `$${formatNumberPattern(v, "#,##0.00")}`;
      case "fixed":
        return formatNumberPattern(v, "0.00");
      case "standard":
        return formatNumberPattern(v, "#,##0.00");
      case "percent":
        return formatNumberPattern(v, "0.00%");
      default:
        return formatNumberPattern(v, fmt);
    }
  }
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return v;
}

function truthy(v: FValue) {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  if (typeof v === "string") return v.trim() !== "" && !/^(no|false|0)$/i.test(v.trim());
  return v !== null;
}
