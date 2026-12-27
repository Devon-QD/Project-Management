import {
  BASE_CURRENCY,
  BASE_CURRENCY_SYMBOL,
  DATE_LOCALE,
} from "@/lib/constants";

/** Format money as TT$1,250,000.00 (SPEC §6.8 / §18). */
export function formatMoney(
  amount: number | string,
  currency: string = BASE_CURRENCY,
  options?: { compact?: boolean }
): string {
  const value = typeof amount === "string" ? Number(amount) : amount;
  if (Number.isNaN(value)) return "—";

  const formatted = new Intl.NumberFormat(DATE_LOCALE, {
    minimumFractionDigits: options?.compact ? 0 : 2,
    maximumFractionDigits: options?.compact ? 1 : 2,
    notation: options?.compact ? "compact" : "standard",
  }).format(value);

  if (currency === "TTD") return `${BASE_CURRENCY_SYMBOL}${formatted}`;
  if (currency === "USD") return `US$${formatted}`;
  return `${currency} ${formatted}`;
}

/**
 * Format a date for display in America/Port_of_Spain as DD/MM/YYYY.
 * Accepts Date, ISO string, or null/undefined.
 */
export function formatDate(
  value: Date | string | null | undefined,
  options?: { withTime?: boolean }
): string {
  if (!value) return "—";
  // A calendar date has no time, so it must not move to another day.
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return formatIsoDate(value);
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "—";

  const parts = new Intl.DateTimeFormat(DATE_LOCALE, {
    timeZone: "America/Port_of_Spain",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    ...(options?.withTime
      ? { hour: "numeric", minute: "2-digit", hour12: true }
      : {}),
  }).formatToParts(date);

  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";

  const datePart = `${get("day")}/${get("month")}/${get("year")}`;
  if (!options?.withTime) return datePart;

  const dayPeriod = get("dayPeriod");
  const timePart = `${get("hour")}:${get("minute")}${dayPeriod ? ` ${dayPeriod}` : ""}`;
  return `${datePart} ${timePart}`;
}

/** Calendar date "YYYY-MM-DD" → DD/MM/YYYY with no timezone shift. */
export function formatIsoDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : formatDate(iso);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function isoParts(iso: string | null | undefined) {
  const m = iso ? /^(\d{4})-(\d{2})-(\d{2})/.exec(iso) : null;
  return m ? { y: Number(m[1]), mo: Number(m[2]), d: Number(m[3]) } : null;
}

/** "YYYY-MM-DD" → "6 Jan 2026" (no timezone shift). */
export function formatDayMonth(iso: string | null | undefined, withYear = true): string {
  const p = isoParts(iso);
  if (!p) return "—";
  const base = `${p.d} ${MONTHS[p.mo - 1]}`;
  return withYear ? `${base} ${p.y}` : base;
}

/**
 * A readable span of two calendar dates: "6 Jan – 30 Apr 2026", or
 * "6 Dec 2025 – 30 Apr 2026" across years. Missing ends read naturally.
 */
export function formatDateRange(
  start: string | null | undefined,
  end: string | null | undefined
): string {
  const s = isoParts(start);
  const e = isoParts(end);
  if (!s && !e) return "No dates yet";
  if (s && !e) return `From ${formatDayMonth(start)}`;
  if (!s && e) return `Until ${formatDayMonth(end)}`;
  const sameYear = s!.y === e!.y;
  return `${formatDayMonth(start, !sameYear)} – ${formatDayMonth(end)}`;
}
