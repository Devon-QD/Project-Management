/**
 * Part-day dates on the server (1.25): a task's calendar and hours per day,
 * dates and times typed in the task panel (a duration such as "4h" or
 * "1.5d" sets the finish), and the status moment.
 *
 * No "server-only" marker so unit tests can load it; it reads the stores.
 */
import { finishFromDuration } from "@/lib/schedule/effort";
import {
  dayEndTime,
  momentOf,
  normalizeTime,
  parseDuration,
  splitMoment,
  storedFinishTime,
  storedStartTime,
} from "@/lib/schedule/part-day";
import { tzDateIso, tzMomentIso } from "@/lib/schedule/progress";
import { addWorkMinutes } from "@/lib/schedule/working-time";
import { getProject, setPartDayScheduling } from "@/modules/projects/store";
import { taskCalendarRow, taskWorkCalendar } from "@/modules/schedule/import/store";
import type { Task } from "@/modules/tasks/store";

const DEFAULT_HPD = 8;

/** Hours per day on the task's calendar (its own, else the project's), 8 when unset. */
export function taskHoursPerDay(projectId: string, calendarId: string | null | undefined): number {
  const h = taskCalendarRow(projectId, calendarId)?.hours_per_day;
  return typeof h === "number" && h > 0 ? h : DEFAULT_HPD;
}

/** Hours per day on the project's calendar (lags in hours convert at this). */
export function projectHoursPerDay(projectId: string): number {
  return taskHoursPerDay(projectId, null);
}

/** The project offers task times and hour durations (Part-day scheduling). */
export function partDayOn(projectId: string): boolean {
  return Boolean(getProject(projectId)?.part_day_scheduling);
}

/**
 * The project's status date (1.35): the date progress is measured to, as
 * set by Update Project or the Status date field; today when none is set.
 */
export function projectStatusDate(projectId: string): string {
  const set = getProject(projectId)?.status_date;
  return typeof set === "string" && /^\d{4}-\d{2}-\d{2}/.test(set) ? set.slice(0, 10) : tzDateIso();
}

/** Whether the project has a status date of its own (1.35), not today. */
export function hasOwnStatusDate(projectId: string): boolean {
  const set = getProject(projectId)?.status_date;
  return typeof set === "string" && /^\d{4}-\d{2}-\d{2}/.test(set);
}

/**
 * The status moment for the engines: the project's status date (1.35), or
 * today. With part-day scheduling on, a time too: the end of the status
 * date's working day, or the time now (work left on a part-day task
 * resumes from it); else the date alone.
 */
export function statusMomentFor(projectId: string): string {
  if (hasOwnStatusDate(projectId)) {
    const date = projectStatusDate(projectId);
    if (!partDayOn(projectId)) return date;
    const cal = taskWorkCalendar(projectId, null);
    const end = dayEndTime(cal, date, projectHoursPerDay(projectId));
    return end ? `${date}T${end}` : date;
  }
  return partDayOn(projectId) ? tzMomentIso() : tzDateIso();
}

function prevDay(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export type ResolvedDates =
  | { ok: true; start_date: string | null; end_date: string | null; start_time: string | null; end_time: string | null }
  | { ok: false; message: string };

/**
 * Dates and times as typed, made ready to store: a time only when it is
 * not the calendar day's start or end, and a duration ("4h", "1.5d", "3")
 * turned into the finish from the start on the task's calendar. Without a
 * duration the finish is as typed.
 */
export function resolveTaskDates(
  task: Pick<Task, "project_id" | "calendar_id">,
  input: {
    start_date: string | null;
    end_date: string | null;
    start_time?: string | null;
    end_time?: string | null;
    duration?: string | null;
  }
): ResolvedDates {
  const cal = taskWorkCalendar(task.project_id, task.calendar_id);
  const hpd = taskHoursPerDay(task.project_id, task.calendar_id);
  const start = input.start_date;
  const startTime = start ? storedStartTime(cal, start, input.start_time, hpd) : null;
  const typedDuration = (input.duration ?? "").trim();
  if (typedDuration) {
    if (!start) return { ok: false, message: "Give a start before a duration." };
    const d = parseDuration(typedDuration, hpd);
    if (!d || !(d.days > 0)) return { ok: false, message: "Write a duration as 4h, 1.5d or 3 (days)." };
    const whole = d.unit === "d" && Math.abs(d.days - Math.round(d.days)) < 1e-9;
    if (whole && !startTime) {
      return {
        ok: true,
        start_date: start,
        end_date: finishFromDuration(start, Math.round(d.days), cal),
        start_time: null,
        end_time: null,
      };
    }
    const at = addWorkMinutes(cal, momentOf(start, startTime), Math.round(d.hours * 60), hpd);
    if (!at) return { ok: false, message: "The calendar has no working time to fit that duration." };
    const m = splitMoment(at);
    // Midnight after the last shift: the end of the day before.
    const endDate = m.time ? m.date : prevDay(m.date);
    return {
      ok: true,
      start_date: start,
      end_date: endDate,
      start_time: startTime,
      end_time: m.time ? storedFinishTime(cal, endDate, m.time, hpd) : null,
    };
  }
  const end = input.end_date;
  const endTime = end ? storedFinishTime(cal, end, input.end_time, hpd) : null;
  if (start && end && start === end && startTime && endTime && endTime <= startTime) {
    return { ok: false, message: "The finish time must be after the start time." };
  }
  return { ok: true, start_date: start, end_date: end, start_time: startTime, end_time: endTime };
}

export type ImportedTimes = {
  start_time: string | null;
  end_time: string | null;
  actual_start_time: string | null;
  actual_finish_time: string | null;
};

/**
 * An imported task's times (1.25), kept only where they are not the start
 * or end of that day on the task's calendar. Null when the file format has
 * no times (CSV, GanttProject): re-import then keeps the task's own.
 */
export function importedTimes(
  projectId: string,
  calendarId: string | null | undefined,
  t: {
    start: string | null;
    finish: string | null;
    actualStart?: string | null;
    actualFinish?: string | null;
    startTime?: string | null;
    finishTime?: string | null;
    actualStartTime?: string | null;
    actualFinishTime?: string | null;
  },
  milestone = false
): ImportedTimes | null {
  if (t.startTime === undefined && t.finishTime === undefined) return null;
  const cal = taskWorkCalendar(projectId, calendarId);
  const hpd = taskHoursPerDay(projectId, calendarId);
  // A milestone is a moment, not work: it stays a whole-day marker.
  if (milestone) return { start_time: null, end_time: null, actual_start_time: null, actual_finish_time: null };
  const start_time = t.start ? storedStartTime(cal, t.start, t.startTime, hpd) : null;
  let end_time = t.finish ? storedFinishTime(cal, t.finish, t.finishTime, hpd) : null;
  if (t.start && t.finish && t.start === t.finish && start_time && end_time && end_time <= start_time) end_time = null;
  return {
    start_time,
    end_time,
    actual_start_time: t.actualStart ? storedStartTime(cal, t.actualStart, t.actualStartTime, hpd) : null,
    actual_finish_time: t.actualFinish ? storedFinishTime(cal, t.actualFinish, t.actualFinishTime, hpd) : null,
  };
}

/** An import that brought times or hour lags turns Part-day scheduling on. True when it did. */
export function turnOnPartDayForImport(projectId: string, found: boolean): boolean {
  if (!found || getProject(projectId)?.part_day_scheduling) return false;
  return Boolean(setPartDayScheduling(projectId, true));
}

/** "HH:MM" or null from a form value. */
export function timeOrNull(raw: unknown): string | null {
  return normalizeTime(raw);
}
