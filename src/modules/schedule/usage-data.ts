import type { AvailabilityPeriod } from "@/lib/schedule/availability";
import { contourOf, type Contour } from "@/lib/schedule/contours";
import type { TaskSegment } from "@/lib/schedule/segments";
import type { DayHours } from "@/lib/schedule/timephased";
import { toTimedWorkCalendar } from "@/lib/schedule/working-time";
import type { WorkCalendar } from "@/lib/working-days";
import { listTimesheetEntries } from "@/modules/field/timesheets";
import {
  listAssignments,
  listCalendars,
  listProjectResourceRates,
  listResources,
  withTypedDays,
} from "@/modules/schedule/import/store";
import { segmentsByTask } from "@/modules/schedule/segments-store";

/** Everything the Task usage / Resource usage grid needs besides the tasks. */
export type UsageData = {
  /** Planned and actual meet here: approved timesheet hours fill the days before it. */
  statusDate: string;
  canEdit: boolean;
  calendars: {
    id: string;
    is_project_calendar: boolean;
    hours_per_day: number;
    calendar: WorkCalendar;
  }[];
  resources: {
    id: string;
    name: string;
    type: "work" | "material" | "cost";
    calendar_id: string | null;
    /** The file's resource UID ("Unassigned" is never over-allocated). */
    msp_uid?: number | null;
    max_units: number | null;
    user_id: string | null;
    /** Most planned overtime hours a week; null = no cap. */
    max_overtime_week?: number | null;
    /** Units over time (1.40); none = max units for all time. */
    availability?: AvailabilityPeriod[] | null;
  }[];
  rates: {
    resource_id: string;
    effective_from: string | null;
    standard_rate: number;
    overtime_rate: number | null;
    /** Project's rate table, A to E (1.40); null = A. */
    rate_table?: string | null;
  }[];
  assignments: {
    id: string;
    task_id: string;
    resource_id: string;
    units: number;
    work_hours: number | null;
    contour: Contour;
    days: DayHours[] | null;
    /** Planned overtime within the work (release D); null = none. */
    overtime_hours?: number | null;
    /** The rate table it is costed at (1.40); null = A. */
    rate_table?: string | null;
  }[];
  /** Approved timesheet hours booked to a task, by day. */
  actuals: { task_id: string; date: string; hours: number; overtime_hours: number; name: string }[];
  /** Split tasks' pieces by task id: no hours fall in their pauses. */
  segments?: Record<string, TaskSegment[]>;
};

/**
 * The usage grid's inputs for one project, read from the live stores. The
 * grid (after its permission checks) and generated reports both use it, so
 * a report's hours match the grid's.
 */
export function usageDataFor(
  projectId: string,
  opts: { statusDate: string; canEdit?: boolean }
): UsageData {
  const { statusDate } = opts;
  const data: UsageData = {
    statusDate,
    canEdit: opts.canEdit ?? false,
    calendars: listCalendars(projectId).map((c) => ({
      id: c.id,
      is_project_calendar: c.is_project_calendar,
      hours_per_day: c.hours_per_day,
      // Carries the calendar's working times when it has them (release H).
      calendar: toTimedWorkCalendar(c),
    })),
    resources: listResources(projectId).map((r) => ({
      id: r.id,
      name: r.name,
      type: r.type,
      calendar_id: r.calendar_id,
      msp_uid: r.msp_uid ?? null,
      max_units: r.max_units ?? null,
      user_id: r.user_id,
      max_overtime_week: r.max_overtime_week ?? null,
      ...(r.availability?.length ? { availability: r.availability } : {}),
    })),
    rates: listProjectResourceRates(projectId).map((r) => ({
      resource_id: r.resource_id,
      effective_from: r.effective_from,
      standard_rate: r.standard_rate,
      overtime_rate: r.overtime_rate ?? null,
      ...(r.rate_table && r.rate_table !== "A" ? { rate_table: r.rate_table } : {}),
    })),
    assignments: withTypedDays(listAssignments(projectId), [projectId]).map((a) => ({
      id: a.id,
      task_id: a.task_id,
      resource_id: a.resource_id,
      units: a.units,
      work_hours: a.work_hours ?? null,
      contour: contourOf(a.contour),
      days: a.days,
      overtime_hours: a.overtime_hours ?? null,
      ...(a.rate_table && a.rate_table !== "A" ? { rate_table: a.rate_table } : {}),
    })),
    segments: Object.fromEntries(segmentsByTask([projectId])),
    actuals: listTimesheetEntries(projectId)
      .filter((e) => e.status === "approved" && e.task_id && e.work_date < statusDate)
      .map((e) => ({
        task_id: e.task_id!,
        date: e.work_date.slice(0, 10),
        hours: e.hours,
        overtime_hours: e.overtime_hours,
        name: e.name,
      })),
  };
  // Standard rates for resources with no rate table yet.
  const haveRates = new Set(data.rates.map((r) => r.resource_id));
  for (const r of listResources(projectId)) {
    if (!haveRates.has(r.id) && r.standard_rate != null && Number.isFinite(r.standard_rate)) {
      data.rates.push({ resource_id: r.id, effective_from: null, standard_rate: r.standard_rate, overtime_rate: null });
    }
  }
  return data;
}
