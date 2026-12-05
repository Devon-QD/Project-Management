"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import { CONTOURS, CONTOUR_LABEL, contourOf, type Contour } from "@/lib/schedule/contours";
import { finishFromDuration, workingDurationDays } from "@/lib/schedule/effort";
import { workingDayTest } from "@/lib/schedule/overallocation";
import { tzDateIso } from "@/lib/schedule/progress";
import {
  addDaysIso,
  contourDuration,
  roundHours,
  spreadAssignment,
  totalAfterEdits,
  type DayHours,
} from "@/lib/schedule/timephased";
import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import { hasPermission, requirePermission } from "@/lib/permissions/check";
import { canViewProject, canWriteProject } from "@/lib/permissions/project-acl";
import { toWorkCalendar, type WorkCalendar } from "@/lib/working-days";
import { requireSession } from "@/modules/auth/actions";
import { listTimesheetEntries } from "@/modules/field/timesheets";
import { getProject } from "@/modules/projects/store";
import {
  getAssignment,
  listAssignmentDays,
  listAssignments,
  listCalendars,
  listProjectResourceRates,
  listResources,
  overallocCalendars,
  setAssignmentDays,
  taskCalendarRow,
  updateAssignment,
  withTypedDays,
} from "@/modules/schedule/import/store";
import { changeTaskDatesAction, type SuccessorShiftPreview } from "@/modules/tasks/actions";
import { getTask, updateTask, type Task } from "@/modules/tasks/store";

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
    max_units: number | null;
    user_id: string | null;
  }[];
  rates: {
    resource_id: string;
    effective_from: string | null;
    standard_rate: number;
    overtime_rate: number | null;
  }[];
  assignments: {
    id: string;
    task_id: string;
    resource_id: string;
    units: number;
    work_hours: number | null;
    contour: Contour;
    days: DayHours[] | null;
  }[];
  /** Approved timesheet hours booked to a task, by day. */
  actuals: { task_id: string; date: string; hours: number; overtime_hours: number; name: string }[];
};

const USAGE_COLLECTIONS = [
  "tasks",
  "schedule_calendars",
  "schedule_resources",
  "schedule_resource_rates",
  "schedule_assignments",
  "schedule_assignment_days",
];

export async function getUsageAction(
  projectId: string
): Promise<{ ok: true; data: UsageData } | { ok: false; error: string }> {
  const session = await requireSession();
  const project = getProject(projectId);
  if (!project || project.org_id !== session.org_id || !canViewProject(session, projectId)) {
    return { ok: false, error: "Project not found." };
  }
  await requirePermission(session, "schedule.view", { projectId });
  await reloadSqlCollections(new Set([...USAGE_COLLECTIONS, "timesheet_entries"]));
  const statusDate = tzDateIso();
  const data: UsageData = {
    statusDate,
    canEdit:
      hasPermission(session, "schedule.edit", { projectId }) && canWriteProject(session, projectId),
    calendars: listCalendars(projectId).map((c) => ({
      id: c.id,
      is_project_calendar: c.is_project_calendar,
      hours_per_day: c.hours_per_day,
      calendar: toWorkCalendar(c),
    })),
    resources: listResources(projectId).map((r) => ({
      id: r.id,
      name: r.name,
      type: r.type,
      calendar_id: r.calendar_id,
      max_units: r.max_units ?? null,
      user_id: r.user_id,
    })),
    rates: listProjectResourceRates(projectId).map((r) => ({
      resource_id: r.resource_id,
      effective_from: r.effective_from,
      standard_rate: r.standard_rate,
      overtime_rate: r.overtime_rate ?? null,
    })),
    assignments: withTypedDays(listAssignments(projectId), [projectId]).map((a) => ({
      id: a.id,
      task_id: a.task_id,
      resource_id: a.resource_id,
      units: a.units,
      work_hours: a.work_hours ?? null,
      contour: contourOf(a.contour),
      days: a.days,
    })),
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
  return { ok: true, data };
}

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2027-02-01");

const setDaysSchema = z.object({
  projectId: z.string().min(1),
  changes: z
    .array(
      z.object({
        assignmentId: z.string().min(1),
        /** Hours typed in this batch (each replaces that day). */
        days: z
          .array(
            z.object({
              date: isoDay,
              hours: z.number().min(0, "Hours can't be negative").max(24, "A day has 24 hours at most"),
            })
          )
          .max(3660)
          .optional(),
        /** Clear every typed day ("Reset to contour"). */
        reset: z.boolean().optional(),
        contour: z.enum(CONTOURS).optional(),
      })
    )
    .min(1)
    .max(2000),
  /** The task versions the grid showed: refuse if a task changed since. */
  taskVersions: z.record(z.string(), z.number().int()).optional(),
});

export type SetAssignmentDaysInput = z.input<typeof setDaysSchema>;

export type UsageDateChange = {
  taskId: string;
  title: string;
  from: string | null;
  to: string;
  reason: string;
  successorShifts: SuccessorShiftPreview[];
};

export type SetAssignmentDaysResult =
  | {
      ok: true;
      assignments: UsageData["assignments"];
      tasks: { id: string; version: number; work_hours: number | null; end_date: string | null }[];
      /** Finishes this batch moved (audited date changes), with their knock-on preview. */
      dateChanges: UsageDateChange[];
    }
  | { ok: false; error: string };

type AuditRow = {
  resource_name: string;
  work_hours: number | null;
  contour: Contour;
  typed_days: number;
};

type Assignment = NonNullable<ReturnType<typeof getAssignment>>;

/**
 * Save a batch of usage-grid edits as one audited action (schedule.edit):
 * typed hours per day, "Reset to contour" and contour changes.
 *
 * - Each assignment's `work_hours` becomes its new total: its days as they
 *   show, with the typed ones replaced (`totalAfterEdits`), worked out on
 *   the dates before anything moves. Each task's work rolls up.
 * - Hours typed past a task's finish move the finish to the last typed day,
 *   through the audited `changeTaskDatesAction` (its knock-on preview comes
 *   back for the grid to show). Everyone on that task gets 0 h on the new
 *   days they were not given, so no one else's days change.
 * - A contour on a fixed-units or fixed-work task keeps the hours, so the
 *   finish moves later when the shape needs more days (never earlier).
 *   Fixed duration keeps its dates and reshapes the hours inside them.
 */
export async function setAssignmentDaysAction(input: SetAssignmentDaysInput): Promise<SetAssignmentDaysResult> {
  const session = await requireSession();
  const parsed = setDaysSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the hours." };
  }
  const { projectId, changes, taskVersions } = parsed.data;
  const project = getProject(projectId);
  if (!project || project.org_id !== session.org_id) {
    return { ok: false, error: "Project not found." };
  }
  await requirePermission(session, "schedule.edit", {
    projectId,
    entityType: "project",
    entityId: projectId,
  });
  if (!canWriteProject(session, projectId)) {
    return { ok: false, error: "You can view this project but not change its schedule." };
  }
  await reloadSqlCollections(new Set(USAGE_COLLECTIONS), { force: true });

  const resources = new Map(listResources(projectId).map((r) => [r.id, r]));
  const calendars = overallocCalendars();
  const resourceName = (id: string) => resources.get(id)?.name ?? "Resource";
  const dates = (task: Task) => ({
    start: task.start_date?.slice(0, 10) ?? null,
    finish: (task.end_date ?? task.start_date)?.slice(0, 10) ?? null,
  });
  const calOf = (task: Task, a: Assignment, finish?: string | null) => {
    const d = dates(task);
    const ref = {
      id: task.id,
      start_date: d.start,
      end_date: finish ?? d.finish,
      calendar_id: task.calendar_id,
      project_id: task.project_id,
    };
    const res = resources.get(a.resource_id);
    return {
      cal: { hoursPerDay: calendars.hoursPerDay?.(ref) ?? null },
      opts: res ? { works: workingDayTest(ref, res, calendars) } : undefined,
    };
  };
  const spreadOf = (task: Task, a: Assignment, typed: DayHours[] | null, finish?: string | null) => {
    const { cal, opts } = calOf(task, a, finish);
    const d = dates(task);
    return spreadAssignment(
      { units: a.units, work_hours: a.work_hours, contour: a.contour, days: typed },
      { start: d.start, finish: finish ?? d.finish },
      cal,
      opts
    );
  };

  // ---- check everything before changing anything
  const byAssignment = new Map<string, (typeof changes)[number]>();
  const taskById = new Map<string, Task>();
  for (const c of changes) {
    const a = getAssignment(c.assignmentId);
    if (!a || a.project_id !== projectId) return { ok: false, error: "That resource assignment is not on this project." };
    const task = getTask(a.task_id);
    if (!task || task.project_id !== projectId) return { ok: false, error: "Task not found." };
    const seen = taskVersions?.[task.id];
    if (seen != null && seen !== task.version) {
      return { ok: false, error: `Someone else changed “${task.title}”. Reload the grid and try again.` };
    }
    const prev = byAssignment.get(a.id);
    byAssignment.set(a.id, {
      ...prev,
      ...c,
      days: [...(prev?.days ?? []), ...(c.days ?? [])],
    });
    taskById.set(task.id, task);
  }

  // Where each task's finish goes: the last day typed with hours, or what a contour needs.
  const newFinish = new Map<string, string>();
  const reasons = new Map<string, string>();
  for (const [aid, c] of byAssignment) {
    const a = getAssignment(aid)!;
    const task = taskById.get(a.task_id)!;
    const { start, finish } = dates(task);
    if (!c.days?.length) continue;
    if (!start || !finish) return { ok: false, error: `“${task.title}” has no dates yet. Give it dates first.` };
    const early = c.days.find((d) => d.date < start);
    if (early) {
      return { ok: false, error: `${early.date} is before “${task.title}” starts (${start}). Move its start first.` };
    }
    for (const d of c.days) {
      if (d.hours > 0 && d.date > finish && d.date > (newFinish.get(task.id) ?? finish)) {
        newFinish.set(task.id, d.date);
        reasons.set(task.id, `Hours typed in the usage grid run to ${d.date}`);
      }
    }
  }
  for (const [aid, c] of byAssignment) {
    if (!c.contour) continue;
    const a = getAssignment(aid)!;
    const task = taskById.get(a.task_id)!;
    const { start, finish } = dates(task);
    if (!start || !finish) continue;
    const others = listAssignments(projectId, task.id).map((x) => ({
      units: x.units,
      work_hours: x.work_hours ?? spreadOf(task, x, null).work,
      contour: x.id === aid ? c.contour : x.contour,
    }));
    const calRow = taskCalendarRow(task.project_id, task.calendar_id);
    const need = contourDuration({ type: task.effort_type, hoursPerDay: calRow?.hours_per_day, assignments: others });
    if (need == null) continue;
    const taskCal = calRow ? toWorkCalendar(calRow) : null;
    if (need <= workingDurationDays(start, finish, taskCal)) continue;
    const to = finishFromDuration(start, need, taskCal);
    if (to > (newFinish.get(task.id) ?? finish)) {
      newFinish.set(task.id, to);
      reasons.set(task.id, `${CONTOUR_LABEL[c.contour]} contour keeps the hours, so it needs ${need} working days`);
    }
  }

  // ---- new totals and typed days, worked out on the dates as they are
  type Next = { a: Assignment; task: Task; typed: DayHours[] | null; work: number | null; contour?: Contour };
  const next = new Map<string, Next>();
  const touched = new Set<string>(byAssignment.keys());
  for (const taskId of newFinish.keys()) {
    for (const x of listAssignments(projectId, taskId)) if (resources.get(x.resource_id)?.type === "work") touched.add(x.id);
  }
  for (const aid of touched) {
    const a = getAssignment(aid)!;
    const task = taskById.get(a.task_id) ?? getTask(a.task_id)!;
    taskById.set(task.id, task);
    const c = byAssignment.get(aid);
    const stored = c?.reset ? [] : listAssignmentDays(aid);
    const edits = new Map((c?.days ?? []).map((d) => [d.date, roundHours(d.hours)]));
    const { finish } = dates(task);
    const moved = newFinish.get(task.id);
    if (moved && finish && moved > finish && !c?.contour) {
      // Everyone keeps their days: 0 h on the new days nobody typed.
      const { opts } = calOf(task, a, moved);
      for (let d = addDaysIso(finish, 1); d <= moved; d = addDaysIso(d, 1)) {
        if (!edits.has(d) && (opts?.works ?? (() => true))(d)) edits.set(d, 0);
      }
    }
    const base = edits.size ? spreadOf(task, { ...a, contour: c?.contour ?? a.contour }, stored) : null;
    const typed = new Map(stored.map((d) => [d.date, d]));
    for (const [date, hours] of edits) typed.set(date, { date, hours, overtime_hours: typed.get(date)?.overtime_hours ?? null });
    next.set(aid, {
      a,
      task,
      typed: c?.reset || edits.size ? [...typed.values()] : null,
      work: base ? totalAfterEdits(base, edits) : null,
      contour: c?.contour,
    });
  }

  // ---- move finishes first (audited, with the knock-on preview)
  const dateChanges: UsageDateChange[] = [];
  for (const [taskId, to] of newFinish) {
    const task = taskById.get(taskId)!;
    const { start, finish } = dates(task);
    if (!start || !finish || to <= finish) continue;
    const res = await changeTaskDatesAction({
      taskId,
      version: task.version,
      start_date: start,
      end_date: to,
      reason: reasons.get(taskId) ?? "Usage grid",
      source: "usage",
    });
    if (!res.ok) return { ok: false, error: res.message ?? "Could not move the finish." };
    dateChanges.push({
      taskId,
      title: task.title,
      from: finish,
      to,
      reason: reasons.get(taskId) ?? "",
      successorShifts: res.successorShifts ?? [],
    });
  }

  // ---- apply
  const auditRow = (id: string): AuditRow => {
    const a = getAssignment(id)!;
    return {
      resource_name: resourceName(a.resource_id),
      work_hours: a.work_hours ?? null,
      contour: contourOf(a.contour),
      typed_days: listAssignmentDays(id).length,
    };
  };
  const before = new Map<string, Map<string, AuditRow>>();
  const workBefore = new Map<string, number | null>();
  for (const n of next.values()) {
    const rows = before.get(n.task.id) ?? new Map<string, AuditRow>();
    rows.set(n.a.id, auditRow(n.a.id));
    before.set(n.task.id, rows);
    if (!workBefore.has(n.task.id)) workBefore.set(n.task.id, n.task.work_hours ?? null);
  }
  for (const n of next.values()) {
    if (n.contour) updateAssignment(n.a.id, { contour: n.contour === "flat" ? null : n.contour });
    if (n.work != null) updateAssignment(n.a.id, { work_hours: n.work });
    if (n.typed) setAssignmentDays(n.a, n.typed);
  }

  // ---- roll each task's work up from its assignments; audit per task
  const tasksOut: { id: string; version: number; work_hours: number | null; end_date: string | null }[] = [];
  for (const [taskId, rowsBefore] of before) {
    let t = getTask(taskId)!;
    const work = roundHours(
      listAssignments(projectId, taskId).reduce((sum, a) => sum + (a.work_hours ?? spreadOf(t, a, null).work), 0)
    );
    if ((t.work_hours ?? null) !== work) {
      const res = updateTask(taskId, { work_hours: work }, undefined, {
        actor: { id: session.sub, name: session.full_name },
      });
      if (res.ok) t = res.task;
    }
    tasksOut.push({ id: taskId, version: t.version, work_hours: t.work_hours ?? null, end_date: t.end_date ?? null });
    const b = [...rowsBefore.values()];
    const after = [...rowsBefore.keys()].map(auditRow);
    const mine = [...next.values()].filter((n) => n.task.id === taskId);
    const resets = mine.filter((n) => byAssignment.get(n.a.id)?.reset).length;
    const contours = mine
      .filter((n) => n.contour)
      .map((n) => `${resourceName(n.a.resource_id)}: ${CONTOUR_LABEL[n.contour!]}`);
    await logAudit({
      session,
      org_id: session.org_id,
      action: "timephased_changed",
      entity_type: "task",
      entity_id: taskId,
      entity_label: t.title,
      project_id: projectId,
      before_data: { assignments: b, work_hours: workBefore.get(taskId) ?? null },
      after_data: {
        assignments: after,
        work_hours: t.work_hours ?? null,
        ...(resets ? { reset: resets } : {}),
        ...(contours.length ? { contours } : {}),
      },
      changed_fields: [
        ...(after.some((r, i) => r.work_hours !== b[i]?.work_hours) ? ["work_hours"] : []),
        ...(after.some((r, i) => r.typed_days !== b[i]?.typed_days) || resets ? ["typed_days"] : []),
        ...(contours.length ? ["contour"] : []),
      ],
    });
  }

  await flushPersistence(null);
  revalidatePath(`/projects/${projectId}/schedule`);
  const out = withTypedDays(
    listAssignments(projectId).filter((a) => next.has(a.id)),
    [projectId]
  ).map((a) => ({
    id: a.id,
    task_id: a.task_id,
    resource_id: a.resource_id,
    units: a.units,
    work_hours: a.work_hours ?? null,
    contour: contourOf(a.contour),
    days: a.days,
  }));
  return { ok: true, assignments: out, tasks: tasksOut, dateChanges };
}
