/**
 * Trinidad & Tobago–oriented working-day calendar (Mon–Fri).
 * Fixed public holidays for planning estimates (not a full statutory calendar).
 * An imported project calendar (weekdays + exceptions) overrides this when given.
 */

const FIXED_HOLIDAYS = new Set([
  "01-01", // New Year
  "03-30", // Spiritual Baptist (approx placeholder)
  "05-30", // Indian Arrival
  "06-19", // Labour Day
  "08-01", // Emancipation
  "08-31", // Independence
  "09-24", // Republic
  "12-25", // Christmas
  "12-26", // Boxing Day
]);

/** Sunday = 0 … Saturday = 6. Exceptions win over weekdays. */
export type WorkCalendar = {
  weekdays: boolean[];
  exceptions: { date: string; working: boolean }[];
};

/**
 * A stored schedule calendar row (`schedule_calendars`: weekday rows with
 * 0 = Sunday, plus dated exceptions) as a WorkCalendar. Pure, so client code
 * can use it too.
 */
export function toWorkCalendar(row: {
  weekdays: { day: number; working: boolean }[];
  exceptions: { date: string; working: boolean }[];
}): WorkCalendar {
  const weekdays = [false, false, false, false, false, false, false];
  for (const d of row.weekdays) {
    if (d.day >= 0 && d.day <= 6) weekdays[d.day] = d.working;
  }
  return {
    weekdays,
    exceptions: row.exceptions.map((e) => ({
      date: e.date,
      working: e.working,
    })),
  };
}

function ymd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function md(d: Date): string {
  return ymd(d).slice(5);
}

export function isWorkingDay(
  date: Date | string,
  calendar?: WorkCalendar | null
): boolean {
  const iso = typeof date === "string" ? date.slice(0, 10) : ymd(date);
  if (calendar && calendar.weekdays.length === 7) {
    const ex = calendar.exceptions.find((e) => e.date === iso);
    if (ex) return ex.working;
    const day = new Date(`${iso}T12:00:00Z`).getUTCDay();
    return Boolean(calendar.weekdays[day]);
  }
  const d = typeof date === "string" ? new Date(`${iso}T12:00:00Z`) : date;
  const day = d.getUTCDay();
  if (day === 0 || day === 6) return false;
  if (FIXED_HOLIDAYS.has(md(d))) return false;
  return true;
}

/** Add N working days (Mon–Fri, skipping TT fixed holidays). N=0 returns start. */
export function addWorkingDays(start: Date | string, workingDays: number): string {
  const d =
    typeof start === "string"
      ? new Date(`${start}T12:00:00Z`)
      : new Date(start.getTime());
  if (workingDays <= 0) {
    while (!isWorkingDay(d)) d.setUTCDate(d.getUTCDate() + 1);
    return ymd(d);
  }
  let left = workingDays;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (isWorkingDay(d)) left -= 1;
  }
  return ymd(d);
}

export function countWorkingDays(
  from: string,
  to: string,
  calendar?: WorkCalendar | null
): number {
  if (to < from) return 0;
  let n = 0;
  const d = new Date(`${from}T12:00:00Z`);
  const end = new Date(`${to}T12:00:00Z`);
  while (d <= end) {
    if (isWorkingDay(d, calendar)) n += 1;
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return n;
}
