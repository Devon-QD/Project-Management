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
