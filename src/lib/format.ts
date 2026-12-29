import {
  BASE_CURRENCY,
  BASE_CURRENCY_SYMBOL,
  DATE_LOCALE,
} from "@/lib/constants";

/** Format money as TT$1,250,000.00, or -TT$591,971.63 (SPEC §6.8 / §18). */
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
  }).format(Math.abs(value));

  // The sign goes before the currency, and an amount that rounds to 0 has none.
  const sign = value < 0 && /[1-9]/.test(formatted) ? "-" : "";
  if (currency === "TTD") return `${sign}${BASE_CURRENCY_SYMBOL}${formatted}`;
  if (currency === "USD") return `${sign}US$${formatted}`;
  return `${sign}${currency} ${formatted}`;
}

/**
 * A moment in America/Port_of_Spain, or a calendar date: "29 Dec 2026", or
 * "29 Dec 2026, 3:14 pm" with the time. Accepts Date, ISO string, or nothing.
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

  const datePart = formatDayMonth(`${get("year")}-${get("month")}-${get("day")}`);
  if (!options?.withTime) return datePart;

  const dayPeriod = get("dayPeriod");
  const timePart = `${get("hour")}:${get("minute")}${dayPeriod ? ` ${dayPeriod}` : ""}`;
  return `${datePart}, ${timePart}`;
}

/** Calendar date "YYYY-MM-DD" → "29 Dec 2026" with no timezone shift. */
export function formatIsoDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  return /^\d{4}-\d{2}-\d{2}/.test(iso) ? formatDayMonth(iso) : formatDate(iso);
}

/** "YYYY-MM…" → "Jan 26" for a chart's month axis, or "Jan 2026" in a sentence. */
export function formatMonth(iso: string, fullYear = false): string {
  const [, month, year] = formatDayMonth(`${iso.slice(0, 7)}-01`).split(" ");
  return month && year ? `${month} ${fullYear ? year : year.slice(2)}` : iso;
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
