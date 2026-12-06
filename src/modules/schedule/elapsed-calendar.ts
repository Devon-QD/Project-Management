/**
 * The project's Elapsed calendar (1.36): every day, 00:00–24:00. A task
 * with an elapsed duration ("5ed", "36eh") runs on it, so the engines, the
 * Gantt and the reports count its time as clock time with nothing else to
 * change (lib/schedule/elapsed.ts). Made the first time a project needs it,
 * and found again by its round-the-clock week, whatever it is renamed to.
 *
 * No "server-only" marker so unit tests can load it.
 */
import { ELAPSED_CALENDAR_NAME } from "@/lib/schedule/elapsed";
import { addCalendar, getCalendar, listCalendars, type ScheduleCalendar } from "@/modules/schedule/import/store";

const ROUND_THE_CLOCK = [0, 1, 2, 3, 4, 5, 6].map(() => [{ from: "00:00", to: "24:00" }]);

/** Every day worked, 24 hours, no days off. */
export function isRoundTheClock(c: Pick<ScheduleCalendar, "weekdays" | "exceptions" | "working_times" | "hours_per_day">) {
  if (c.hours_per_day !== 24) return false;
  if (c.exceptions.some((e) => !e.working)) return false;
  const working = new Set(c.weekdays.filter((d) => d.working).map((d) => d.day));
  if (working.size !== 7) return false;
  const times = c.working_times;
  if (!times) return true;
  return times.every((day) => day.length === 1 && day[0]!.from === "00:00" && day[0]!.to === "24:00");
}

/** The project's Elapsed calendar, if it has one. */
export function findElapsedCalendar(projectId: string): ScheduleCalendar | null {
  const list = listCalendars(projectId);
  return list.find((c) => c.name === ELAPSED_CALENDAR_NAME && isRoundTheClock(c)) ?? list.find(isRoundTheClock) ?? null;
}

/** The project's Elapsed calendar, made now if it has none. */
export function ensureElapsedCalendar(projectId: string, orgId: string | null): ScheduleCalendar {
  const found = findElapsedCalendar(projectId);
  if (found) return found;
  return addCalendar({
    id: crypto.randomUUID(),
    org_id: orgId,
    project_id: projectId,
    msp_uid: null,
    name: ELAPSED_CALENDAR_NAME,
    is_project_calendar: false,
    hours_per_day: 24,
    weekdays: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, working: true })),
    exceptions: [],
    working_times: ROUND_THE_CLOCK.map((d) => d.map((r) => ({ ...r }))),
  });
}

/** Whether a task's calendar is an Elapsed one. */
export function isElapsedCalendarId(calendarId: string | null | undefined): boolean {
  if (!calendarId) return false;
  const c = getCalendar(calendarId);
  return Boolean(c && isRoundTheClock(c));
}
