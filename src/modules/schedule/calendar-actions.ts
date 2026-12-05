"use server";

/**
 * Calendar working times (release H): the calendar editor in Resources &
 * calendars saves shift hours per weekday and hours on dated exceptions
 * here. schedule.manage on the project; every save is in the audit log.
 * `hours_per_day` and the weekday flags follow the shift hours
 * (`syncWorkingTimes`), so day-based engines and the Gantt agree with them.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import { requirePermission } from "@/lib/permissions/check";
import { canWriteProject } from "@/lib/permissions/project-acl";
import {
  describeRanges,
  hoursPerDayFromTimes,
  normalizeRanges,
  rangesError,
  WEEKDAY_SHORT,
  WORKING_TIMES_PRESETS,
  type WeekTimes,
} from "@/lib/schedule/working-time";
import { requireSession } from "@/modules/auth/actions";
import { getProject } from "@/modules/projects/store";
import {
  addCalendar,
  getCalendar,
  listCalendars,
  updateCalendar,
  type ScheduleCalendar,
} from "@/modules/schedule/import/store";

const hm = z.string().regex(/^\d{1,2}:\d{2}$/, "Times are written as HH:MM, for example 07:30.");
const range = z.object({ from: hm, to: hm });
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2027-02-01");

const saveSchema = z.object({
  calendarId: z.string().min(1),
  name: z.string().trim().min(1).max(200).optional(),
  /** Seven lists, 0 = Sunday; null = go back to a day-based calendar. */
  working_times: z.array(z.array(range).max(12)).length(7).nullable(),
  /** Dated exceptions with their hours. Absent = keep the calendar's. */
  exceptions: z
    .array(
      z.object({
        date: isoDay,
        name: z.string().trim().max(200),
        working: z.boolean(),
        times: z.array(range).max(12).nullish(),
      })
    )
    .max(2000)
    .optional(),
});

export type SaveWorkingTimesInput = z.infer<typeof saveSchema>;

export type CalendarSaveResult =
  | { ok: true; calendar: ScheduleCalendar }
  | { ok: false; error: string };

async function sessionFor(projectId: string) {
  const session = await requireSession();
  const project = getProject(projectId);
  if (!project || project.org_id !== session.org_id) return null;
  await requirePermission(session, "schedule.manage", { projectId });
  if (!canWriteProject(session, projectId)) return null;
  return { session, project };
}

/** The week as one line per working day, for the audit log. */
function weekSummary(times: WeekTimes | null | undefined): string[] {
  if (!times) return ["Day-based (hours per day only)"];
  return [1, 2, 3, 4, 5, 6, 0].map((d) => `${WEEKDAY_SHORT[d]}: ${describeRanges(times[d])}`);
}

function weekError(times: readonly { from: string; to: string }[][]): string | null {
  for (let d = 0; d < 7; d++) {
    const err = rangesError(times[d] ?? []);
    if (err) return `${WEEKDAY_SHORT[d]}: ${err}`;
  }
  if (!times.some((day) => normalizeRanges(day).length)) {
    return "Give at least one working day some hours, or remove the working times.";
  }
  return null;
}

/**
 * Save a calendar's shift hours (and, when given, its exceptions with their
 * hours). Null working times turn the calendar back into a day-based one
 * that keeps its hours per day.
 */
export async function saveCalendarWorkingTimesAction(input: SaveWorkingTimesInput): Promise<CalendarSaveResult> {
  const parsed = saveSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the times." };
  const data = parsed.data;
  await reloadSqlCollections(new Set(["schedule_calendars"]));
  const before = getCalendar(data.calendarId);
  if (!before) return { ok: false, error: "Calendar not found." };
  const ctx = await sessionFor(before.project_id);
  if (!ctx) return { ok: false, error: "You can't change calendars on this project." };

  if (data.working_times) {
    const err = weekError(data.working_times);
    if (err) return { ok: false, error: err };
  }
  for (const e of data.exceptions ?? []) {
    if (!e.working || !e.times?.length) continue;
    const err = rangesError(e.times);
    if (err) return { ok: false, error: `${e.date}: ${err}` };
  }

  const snapshot = {
    name: before.name,
    hours_per_day: before.hours_per_day,
    week: weekSummary(before.working_times),
    exceptions: before.exceptions.length,
  };
  // Automatic tasks keep their working days (and part-day hours) across the change (1.25).
  const { durationsOnCalendar } = await import("@/modules/schedule/auto-reschedule");
  const kept = durationsOnCalendar(before.project_id, before.id);
  const row = updateCalendar(data.calendarId, {
    name: data.name,
    working_times: data.working_times
      ? data.working_times.map((day) => normalizeRanges(day))
      : null,
    exceptions: data.exceptions?.map((e) => ({
      date: e.date,
      name: e.name || (e.working ? "Working day" : "Holiday"),
      working: e.working,
      ...(e.working && e.times?.length ? { times: normalizeRanges(e.times) } : {}),
    })),
  });
  if (!row) return { ok: false, error: "Calendar not found." };

  await logAudit({
    session: ctx.session,
    org_id: ctx.session.org_id,
    action: "schedule_calendar_working_times_updated",
    entity_type: "schedule_calendar",
    entity_id: row.id,
    entity_label: row.name,
    project_id: row.project_id,
    before_data: snapshot,
    after_data: {
      name: row.name,
      hours_per_day: row.hours_per_day,
      week: weekSummary(row.working_times),
      exceptions: row.exceptions.length,
    },
  });
  // Automatic tasks on it follow its new working days (1.23).
  // Loaded here: it writes dates (server-only), as in updateScheduleCalendarAction.
  const { rescheduleProject } = await import("@/modules/schedule/auto-reschedule");
  await rescheduleProject(row.project_id, `the working times of the calendar '${row.name}' changed`, {
    session: ctx.session,
    ...kept,
  });
  revalidatePath(`/projects/${row.project_id}/schedule`);
  await flushPersistence(null);
  return { ok: true, calendar: row };
}

const createSchema = z.object({
  projectId: z.string().min(1),
  name: z.string().trim().min(1).max(200).optional(),
  preset: z.enum(["office", "site", "two_shifts", "24_hours"]).optional(),
});

/**
 * Give a project that has no calendar (a CSV import, a blank project) its
 * project calendar, with a preset's working times (Office 8–5 by default).
 * Until then Monday–Friday, 8 hours a day is assumed, which is what the
 * Office preset gives, so no task moves.
 */
export async function createProjectCalendarAction(
  input: z.infer<typeof createSchema>
): Promise<CalendarSaveResult> {
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Choose a project." };
  const ctx = await sessionFor(parsed.data.projectId);
  if (!ctx) return { ok: false, error: "You can't change calendars on this project." };
  await reloadSqlCollections(new Set(["schedule_calendars"]));
  const projectId = ctx.project.id;
  const existing = listCalendars(projectId);
  const preset = WORKING_TIMES_PRESETS.find((p) => p.key === (parsed.data.preset ?? "office"))!;
  const times = preset.times.map((day) => day.map((r) => ({ ...r })));
  const row: ScheduleCalendar = {
    id: crypto.randomUUID(),
    org_id: ctx.session.org_id,
    project_id: projectId,
    msp_uid: null,
    name: parsed.data.name ?? (existing.length ? `${preset.label} calendar` : "Standard"),
    is_project_calendar: existing.length === 0,
    hours_per_day: hoursPerDayFromTimes(times) ?? 8,
    weekdays: times.map((day, d) => ({ day: d, working: day.length > 0 })),
    exceptions: [],
    working_times: times,
  };
  addCalendar(row);
  await logAudit({
    session: ctx.session,
    org_id: ctx.session.org_id,
    action: "schedule_calendar_created",
    entity_type: "schedule_calendar",
    entity_id: row.id,
    entity_label: row.name,
    project_id: projectId,
    after_data: {
      name: row.name,
      project_calendar: row.is_project_calendar,
      hours_per_day: row.hours_per_day,
      week: weekSummary(row.working_times),
    },
  });
  if (row.is_project_calendar) {
    // Automatic tasks on it follow its new working days (1.23).
    // Loaded here: it writes dates (server-only), as in updateScheduleCalendarAction.
    const { rescheduleProject } = await import("@/modules/schedule/auto-reschedule");
    await rescheduleProject(projectId, `the project calendar '${row.name}' was set up`, { session: ctx.session });
  }
  revalidatePath(`/projects/${projectId}/schedule`);
  await flushPersistence(null);
  return { ok: true, calendar: row };
}
