import { dayIso, isoDay, tzDateIso } from "@/lib/schedule/progress";

const DAY_MS = 86_400_000;

/** Monday of the ISO-like week containing `day` (date-only, UTC arithmetic). */
export function weekStartMonday(day: string): string {
  const d = isoDay(day.slice(0, 10));
  const dow = new Date(d * DAY_MS).getUTCDay(); // 0=Sun … 6=Sat
  const offset = dow === 0 ? -6 : 1 - dow;
  return dayIso(d + offset);
}

/** Saturday ending the week that starts on `weekStart` (Monday). */
export function weekEndSaturday(weekStart: string): string {
  return dayIso(isoDay(weekStart) + 6);
}

/** Add whole weeks to a Monday week-start. */
export function addWeeks(weekStart: string, weeks: number): string {
  return dayIso(isoDay(weekStart) + weeks * 7);
}

/** Inclusive list of Monday week-starts from `from` through the week of `to`. */
export function weekStartsBetween(from: string, to: string): string[] {
  const start = weekStartMonday(from);
  const end = weekStartMonday(to);
  const out: string[] = [];
  for (let d = isoDay(start); d <= isoDay(end); d += 7) {
    out.push(dayIso(d));
  }
  return out;
}

/** Calendar days from `from` through `to` inclusive (YYYY-MM-DD). */
export function daysBetween(from: string, to: string): string[] {
  const a = isoDay(from.slice(0, 10));
  const b = isoDay(to.slice(0, 10));
  if (b < a) return [];
  const out: string[] = [];
  for (let d = a; d <= b; d++) out.push(dayIso(d));
  return out;
}

/** Port-of-Spain calendar date for an instant. */
export function eventDay(isoTs: string): string {
  return tzDateIso(isoTs);
}

/** Whole weeks from as-of (Monday week) until the week containing target (ceil). */
export function weeksUntilDate(asOf: string, targetDate: string): number {
  const a = weekStartMonday(asOf);
  const t = weekStartMonday(targetDate);
  const delta = isoDay(t) - isoDay(a);
  if (delta <= 0) return 0;
  return Math.ceil(delta / 7);
}
