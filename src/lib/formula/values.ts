/**
 * Values a formula works with, and the conversions between them.
 *
 * Dates are whole days (no time of day), as everywhere else in the app:
 * an {@link FDate} holds days since 1970-01-01 (UTC). Null is Project's
 * "NA": an unset date, an empty field.
 */

export class FDate {
  /**
   * `end`: the date stands for the end of that day (a Finish, a Deadline),
   * as Project's 17:00. Only working-day maths (ProjDateDiff, ProjDateAdd)
   * looks at it, so Mon start → Fri finish is 5 working days, as in Project;
   * comparisons and display use the day alone.
   */
  constructor(
    readonly day: number,
    readonly end = false
  ) {}
}

export type FValue = number | string | boolean | FDate | null;

/** What went wrong, in words a scheduler understands. `pos` is a 0-based character offset. */
export class FormulaError extends Error {
  constructor(
    message: string,
    readonly pos: number | null = null
  ) {
    super(message);
    this.name = "FormulaError";
  }
}

/** Longest text a formula may build; longer is an error, not a slow page. */
export const MAX_TEXT = 10_000;

const DAY_MS = 86_400_000;
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})/;

/** "2026-01-31" (or a timestamp starting so) → day number; null when not a real date. */
export function dayFromIso(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const m = ISO_RE.exec(iso);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) {
    return null;
  }
  return Math.round(t / DAY_MS);
}

export function isoFromDay(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

export function dateFromIso(iso: string | null | undefined): FDate | null {
  const d = dayFromIso(iso);
  return d == null ? null : new FDate(d);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_INDEX = new Map(
  ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"].flatMap(
    (name, i) => [
      [name, i] as const,
      [name.slice(0, 3), i] as const,
    ]
  )
);

/** "31 Jan 2026": how dates read in text the formula builds. */
export function formatDate(d: FDate): string {
  const dt = new Date(d.day * DAY_MS);
  return `${dt.getUTCDate()} ${MONTHS[dt.getUTCMonth()]} ${dt.getUTCFullYear()}`;
}

/**
 * Text → date. Takes ISO ("2026-01-31"), Project's US style ("1/31/2026"),
 * and written dates ("31 Jan 2026", "Jan 31, 2026"). Null when it is not one.
 */
export function parseDateText(raw: string): FDate | null {
  const s = raw.trim();
  if (!s) return null;
  const iso = dayFromIso(s);
  if (iso != null && /^\d{4}-\d{2}-\d{2}(?:[T ].*)?$/.test(s)) return new FDate(iso);
  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})(?:\s.*)?$/.exec(s);
  if (m) {
    const y = m[3]!.length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return ymd(y, Number(m[1]) - 1, Number(m[2]));
  }
  m = /^(\d{1,2})\s+([A-Za-z]+)\.?,?\s+(\d{4})$/.exec(s);
  if (m) {
    const mo = MONTH_INDEX.get(m[2]!.toLowerCase());
    return mo == null ? null : ymd(Number(m[3]), mo, Number(m[1]));
  }
  m = /^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(s);
  if (m) {
    const mo = MONTH_INDEX.get(m[1]!.toLowerCase());
    return mo == null ? null : ymd(Number(m[3]), mo, Number(m[2]));
  }
  return null;
}

function ymd(y: number, month0: number, d: number): FDate | null {
  const t = Date.UTC(y, month0, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== month0 || back.getUTCDate() !== d) return null;
  return new FDate(Math.round(t / DAY_MS));
}

/** Short, exact number text: 3, 2.5, 0.333333 (no float noise like 0.30000000000000004). */
export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  if (Number.isInteger(n)) return String(n);
  return String(Number(n.toPrecision(12)));
}

export function typeName(v: FValue): string {
  if (v === null) return "nothing";
  if (v instanceof FDate) return "a date";
  if (typeof v === "number") return "a number";
  if (typeof v === "boolean") return "Yes/No";
  return "text";
}

/** Text as a number, the way VBA's Val-like conversion reads it; null when it is not one. */
export function numberFromText(s: string): number | null {
  const t = s.trim().replace(/,/g, "");
  if (!t) return null;
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?%?$/.test(t)) return null;
  const pct = t.endsWith("%");
  const n = Number(pct ? t.slice(0, -1) : t);
  if (!Number.isFinite(n)) return null;
  return pct ? n / 100 : n;
}

/** For arithmetic. Null stays null (callers propagate it); bad text is an error. */
export function toNumber(v: FValue, what = "This"): number | null {
  if (v === null) return null;
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v instanceof FDate) {
    throw new FormulaError(`${what} needs a number but got a date. Use ProjDateDiff or DateDiff to turn dates into days.`);
  }
  const n = numberFromText(v);
  if (n == null) throw new FormulaError(`${what} needs a number but got the text "${clip(v)}".`);
  return n;
}

export function toText(v: FValue): string {
  if (v === null) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number") return formatNumber(v);
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return formatDate(v);
}

export function toDate(v: FValue, what = "This"): FDate | null {
  if (v === null) return null;
  if (v instanceof FDate) return v;
  if (typeof v === "string") {
    if (!v.trim() || v.trim().toUpperCase() === "NA") return null;
    const d = parseDateText(v);
    if (d) return d;
    throw new FormulaError(`${what} needs a date but got the text "${clip(v)}".`);
  }
  throw new FormulaError(`${what} needs a date but got ${typeName(v)}.`);
}

/** Truthiness for IIf, And, Or, Not and Switch: null and empty text are false. */
export function toBool(v: FValue): boolean {
  if (v === null) return false;
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  if (v instanceof FDate) return true;
  const t = v.trim().toLowerCase();
  if (t === "" || t === "no" || t === "false" || t === "0") return false;
  return true;
}

export function clip(s: string, n = 40) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

export function checkText(s: string): string {
  if (s.length > MAX_TEXT) {
    throw new FormulaError(`The text this builds is longer than ${MAX_TEXT.toLocaleString("en")} characters.`);
  }
  return s;
}

/** Plain JSON for a value: dates as ISO strings. */
export function jsonValue(v: FValue): number | string | boolean | null {
  if (v instanceof FDate) return isoFromDay(v.day);
  if (typeof v === "number" && !Number.isFinite(v)) return null;
  return v;
}
