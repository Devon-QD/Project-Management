/** Calendar-day maths for FIDIC deadlines (calendar "day", not working days). */

const DAY_MS = 86_400_000;

export function parseIsoDate(iso: string): string {
  return iso.slice(0, 10);
}

export function addCalendarDays(anchorIso: string, days: number): string {
  const d = new Date(`${parseIsoDate(anchorIso)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function calendarDaysBetween(fromIso: string, toIso: string): number {
  const a = Math.floor(Date.parse(`${parseIsoDate(fromIso)}T00:00:00Z`) / DAY_MS);
  const b = Math.floor(Date.parse(`${parseIsoDate(toIso)}T00:00:00Z`) / DAY_MS);
  return b - a;
}

export function todayIsoAst(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Port_of_Spain",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}