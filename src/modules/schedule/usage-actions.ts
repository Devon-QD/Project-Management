"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { formatIsoDate } from "@/lib/format";
import { logAudit } from "@/lib/audit/log";
import { CONTOURS, CONTOUR_LABEL, contourOf, type Contour } from "@/lib/schedule/contours";
import {
  DEFAULT_HOURS_PER_DAY,
  effortClock,
  effortTypeOf,
  finishFromDuration,
  overtimeDuration,
  regularDaysNeeded,
  workingDurationDays,
} from "@/lib/schedule/effort";
import { toTimedWorkCalendar } from "@/lib/schedule/working-time";
import { workingDayTest, workingHoursTest } from "@/lib/schedule/overallocation";
import { projectStatusDate } from "@/modules/schedule/part-day-server";
import { extendSegmentsTo } from "@/lib/schedule/segments";
import {
  addDaysIso,
  contourDuration,
  roundHours,
  spreadAssignment,
  splitTypedHours,
  totalAfterEdits,
  type DayHours,
} from "@/lib/schedule/timephased";
import { collectionsRevision, flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import { hasPermission, requirePermission } from "@/lib/permissions/check";
import { canViewProject, canWriteProject } from "@/lib/permissions/project-acl";
import { toWorkCalendar } from "@/lib/working-days";
import { requireSession } from "@/modules/auth/actions";
import { getProject } from "@/modules/projects/store";
import {
  getAssignment,
  listAssignmentDays,
  listAssignments,
  listResources,
  overallocCalendars,
  setAssignmentDays,
  taskCalendarRow,
  updateAssignment,
  withTypedDays,
} from "@/modules/schedule/import/store";
import { usageDataFor, type UsageData as UsageDataShape } from "@/modules/schedule/usage-data";
import { changeTaskDatesAction, type SuccessorShiftPreview } from "@/modules/tasks/actions";
import { segmentsByTask } from "@/modules/schedule/segments-store";
import { getTask, updateTask, type Task } from "@/modules/tasks/store";

// A type alias, not `export type { UsageData }`: Turbopack's "use server"
// transform counts a re-exported name as a server action and throws
// "UsageData is not defined" when the schedule page loads in dev.
export type UsageData = UsageDataShape;

const USAGE_COLLECTIONS = [
  "tasks",
  "schedule_calendars",
  "schedule_resources",
  "schedule_resource_rates",
  "schedule_assignments",
  "schedule_assignment_days",
  "task_segments",
];

/**
 * The usage grid's data. `known` is the revision of the copy the browser
 * already holds: when nothing it is built from has changed since, the
 * answer is just "unchanged" (no payload, no rebuild). The revision is the
 * generations of the collections read (see collectionsRevision) plus the
 * status date and edit right; null when the worker can't say, and then the
 * data is always sent.
 */
export async function getUsageAction(
  projectId: string,
  known?: string | null
): Promise<
  | { ok: true; revision: string | null; data: UsageData }
  | { ok: true; revision: string; unchanged: true }
  | { ok: false; error: string }
> {
  const session = await requireSession();
  const project = getProject(projectId);
  if (!project || project.org_id !== session.org_id || !canViewProject(session, projectId)) {
    return { ok: false, error: "Project not found." };
  }
  await requirePermission(session, "schedule.view", { projectId });
  const keys = [...USAGE_COLLECTIONS, "timesheet_entries"];
  await reloadSqlCollections(new Set(keys));
  const statusDate = projectStatusDate(projectId);
  const canEdit =
    hasPermission(session, "schedule.edit", { projectId }) && canWriteProject(session, projectId);
  const gens = collectionsRevision(keys);
  const revision = gens ? `${projectId}|${statusDate}|${canEdit ? "edit" : "view"}|${gens}` : null;
  if (revision && known === revision) return { ok: true, revision, unchanged: true };
  const data = usageDataFor(projectId, { statusDate, canEdit });
  return { ok: true, revision, data };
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
      opts: res
        ? { works: workingDayTest(ref, res, calendars), hoursOn: workingHoursTest(ref, res, calendars) }
        : undefined,
    };
  };
  const pieces = segmentsByTask([projectId]);
  const spreadOf = (task: Task, a: Assignment, typed: DayHours[] | null, finish?: string | null) => {
    const { cal, opts } = calOf(task, a, finish);
    const d = dates(task);
    return spreadAssignment(
      { units: a.units, work_hours: a.work_hours, contour: a.contour, days: typed, overtime_hours: a.overtime_hours },
      {
        start: d.start,
        finish: finish ?? d.finish,
        // A finish moved later grows the last piece (as the date change will).
        segments: extendSegmentsTo(pieces.get(task.id), finish ?? d.finish),
      },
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
      return { ok: false, error: `${formatIsoDate(early.date)} is before “${task.title}” starts (${formatIsoDate(start)}). Move its start first.` };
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
      overtime_hours: x.overtime_hours,
    }));
    const calRow = taskCalendarRow(task.project_id, task.calendar_id);
    const taskCal = calRow ? toWorkCalendar(calRow) : null;
    const segs = pieces.get(task.id) ?? null;
    // Days the contour needs, each counting its own hours when the calendar has working times.
    const clock = effortClock(start, calRow ? toTimedWorkCalendar(calRow) : null, segs);
    const need = clock
      ? effortTypeOf(task.effort_type) === "fixed_duration"
        ? null
        : regularDaysNeeded(others, calRow?.hours_per_day ?? DEFAULT_HOURS_PER_DAY, clock) || null
      : contourDuration({ type: task.effort_type, hoursPerDay: calRow?.hours_per_day, assignments: others });
    if (need == null) continue;
    if (need <= workingDurationDays(start, finish, taskCal, segs)) continue;
    const to = finishFromDuration(start, need, taskCal, segs);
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
    const regular = new Map<string, number>();
    if (base && base.overtime > 1e-9) {
      // The row shows overtime too: what was typed is the day's total.
      for (const [date, s] of splitTypedHours(base, edits)) {
        regular.set(date, s.hours);
        typed.set(date, { date, hours: s.hours, overtime_hours: s.overtime || null });
      }
    } else {
      for (const [date, hours] of edits) {
        regular.set(date, hours);
        typed.set(date, { date, hours, overtime_hours: typed.get(date)?.overtime_hours ?? null });
      }
    }
    next.set(aid, {
      a,
      task,
      typed: c?.reset || edits.size ? [...typed.values()] : null,
      work: base ? totalAfterEdits(base, regular) : null,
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
    overtime_hours: a.overtime_hours ?? null,
  }));
  return { ok: true, assignments: out, tasks: tasksOut, dateChanges };
}

const setOvertimeSchema = z.object({
  projectId: z.string().min(1),
  assignmentId: z.string().min(1),
  overtimeHours: z
    .number()
    .min(0, "Overtime can't be negative")
    .max(1_000_000, "That is more overtime than a task can hold"),
  /** The task version the grid showed: refuse if the task changed since. */
  taskVersion: z.number().int().optional(),
});

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * Set an assignment's planned overtime (the Overtime row's total in the
 * usage grid). Overtime is part of the work; only regular hours need days,
 * so more overtime shortens the task (`overtimeDuration`) and the finish
 * moves through the audited `changeTaskDatesAction`. Overtime pinned to
 * typed days is spread again. One `overtime_changed` audit row.
 */
export async function setAssignmentOvertimeAction(
  input: z.input<typeof setOvertimeSchema>
): Promise<SetAssignmentDaysResult> {
  const session = await requireSession();
  const parsed = setOvertimeSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the hours." };
  }
  const { projectId, assignmentId, taskVersion } = parsed.data;
  const project = getProject(projectId);
  if (!project || project.org_id !== session.org_id) return { ok: false, error: "Project not found." };
  await requirePermission(session, "schedule.edit", {
    projectId,
    entityType: "project",
    entityId: projectId,
  });
  if (!canWriteProject(session, projectId)) {
    return { ok: false, error: "You can view this project but not change its schedule." };
  }
  await reloadSqlCollections(new Set(USAGE_COLLECTIONS), { force: true });

  const a = getAssignment(assignmentId);
  if (!a || a.project_id !== projectId) return { ok: false, error: "That resource assignment is not on this project." };
  const resources = new Map(listResources(projectId).map((r) => [r.id, r]));
  const res = resources.get(a.resource_id);
  if (res?.type !== "work") return { ok: false, error: "Only work resources take overtime." };
  let task = getTask(a.task_id);
  if (!task || task.project_id !== projectId) return { ok: false, error: "Task not found." };
  if (taskVersion != null && taskVersion !== task.version) {
    return { ok: false, error: `Someone else changed “${task.title}”. Reload the grid and try again.` };
  }

  const calendars = overallocCalendars();
  const pieces = segmentsByTask([projectId]);
  const start = task.start_date?.slice(0, 10) ?? null;
  const finish = (task.end_date ?? task.start_date)?.slice(0, 10) ?? null;
  const spreadOf = (x: Assignment) => {
    const ref = {
      id: task!.id,
      start_date: start,
      end_date: finish,
      calendar_id: task!.calendar_id,
      project_id: task!.project_id,
    };
    const r = resources.get(x.resource_id);
    return spreadAssignment(
      { units: x.units, work_hours: x.work_hours, contour: x.contour, days: listAssignmentDays(x.id) },
      { start, finish, segments: pieces.get(task!.id) ?? null },
      { hoursPerDay: calendars.hoursPerDay?.(ref) ?? null },
      r ? { works: workingDayTest(ref, r, calendars), hoursOn: workingHoursTest(ref, r, calendars) } : undefined
    );
  };

  const work = a.work_hours ?? roundHours(spreadOf(a).work);
  const hours = roundHours(parsed.data.overtimeHours);
  if (hours > work + 1e-9) {
    return { ok: false, error: `Overtime can't be more than the work (${work} h).` };
  }
  const before = a.overtime_hours ?? 0;
  const out = () =>
    withTypedDays(listAssignments(projectId, task!.id), [projectId]).map((x) => ({
      id: x.id,
      task_id: x.task_id,
      resource_id: x.resource_id,
      units: x.units,
      work_hours: x.work_hours ?? null,
      contour: contourOf(x.contour),
      days: x.days,
      overtime_hours: x.overtime_hours ?? null,
    }));
  const taskOut = () => [
    { id: task!.id, version: task!.version, work_hours: task!.work_hours ?? null, end_date: task!.end_date ?? null },
  ];
  if (Math.abs(before - hours) < 1e-9) return { ok: true, assignments: out(), tasks: taskOut(), dateChanges: [] };

  // ---- the duration regular hours need (quantity-driven tasks and milestones keep theirs)
  const dateChanges: UsageDateChange[] = [];
  const quantityDriven = (task.qty_planned ?? 0) > 0 && (task.production_rate ?? 0) > 0;
  const fmt = (n: number) => String(roundHours(n));
  let reason = `Overtime ${fmt(before)} h → ${fmt(hours)} h for ${res.name}`;
  if (start && finish && !quantityDriven && !task.milestone) {
    const calRow = taskCalendarRow(task.project_id, task.calendar_id);
    const taskCal = calRow ? toWorkCalendar(calRow) : null;
    const segs = pieces.get(task.id) ?? null;
    const days = workingDurationDays(start, finish, taskCal, segs);
    const crew = listAssignments(projectId, task.id).filter((x) => resources.get(x.resource_id)?.type === "work");
    const row = (x: Assignment, ot: number | null | undefined) => ({
      units: x.units,
      work_hours: x.id === a.id ? work : (x.work_hours ?? spreadOf(x).work),
      contour: x.contour,
      overtime_hours: ot ?? null,
    });
    const need = overtimeDuration({
      durationDays: days,
      hoursPerDay: calRow?.hours_per_day ?? DEFAULT_HOURS_PER_DAY,
      before: crew.map((x) => row(x, x.overtime_hours)),
      after: crew.map((x) => row(x, x.id === a.id ? hours : x.overtime_hours)),
      // Each day counts its own hours when the calendar has working times.
      clock: effortClock(start, calRow ? toTimedWorkCalendar(calRow) : null, segs),
    });
    if (need !== days) {
      reason = `Overtime ${fmt(before)} h → ${fmt(hours)} h for ${res.name} (regular hours decide the duration): ${plural(days, "working day")} → ${plural(need, "working day")}`;
      if (task.date_locked) {
        return { ok: false, error: `“${task.title}” has locked dates, so its duration can't change. Unlock them first.` };
      }
      const to = finishFromDuration(start, need, taskCal, segs);
      const moved = await changeTaskDatesAction({
        taskId: task.id,
        version: task.version,
        start_date: start,
        end_date: to,
        reason,
        source: "usage",
      });
      if (!moved.ok) return { ok: false, error: moved.message ?? "Could not move the finish." };
      dateChanges.push({
        taskId: task.id,
        title: task.title,
        from: finish,
        to,
        reason,
        successorShifts: moved.successorShifts ?? [],
      });
    }
  }

  // ---- apply: the total is spread again, so overtime pinned to typed days is let go
  const auditRow = () => ({
    resource_name: res.name,
    overtime_hours: getAssignment(a.id)?.overtime_hours ?? null,
    work_hours: getAssignment(a.id)?.work_hours ?? null,
  });
  const rowBefore = auditRow();
  const typed = listAssignmentDays(a.id);
  if (typed.some((d) => (d.overtime_hours ?? 0) > 0)) {
    setAssignmentDays(
      a,
      typed.map((d) => ({ date: d.date, hours: d.hours, overtime_hours: null }))
    );
  }
  updateAssignment(a.id, {
    overtime_hours: hours > 0 ? hours : null,
    ...(a.work_hours == null ? { work_hours: work } : {}),
  });
  task = getTask(task.id)!;
  if (task.work_hours == null || rowBefore.work_hours == null) {
    const total = roundHours(
      listAssignments(projectId, task.id)
        .filter((x) => resources.get(x.resource_id)?.type === "work")
        .reduce((sum, x) => sum + (x.work_hours ?? spreadOf(x).work), 0)
    );
    if ((task.work_hours ?? null) !== total) {
      const up = updateTask(task.id, { work_hours: total }, undefined, {
        actor: { id: session.sub, name: session.full_name },
      });
      if (up.ok) task = up.task;
    }
  }
  await logAudit({
    session,
    org_id: session.org_id,
    action: "overtime_changed",
    entity_type: "task",
    entity_id: task.id,
    entity_label: task.title,
    project_id: projectId,
    before_data: { assignments: [rowBefore] },
    after_data: { assignments: [auditRow()], reason },
    changed_fields: ["overtime_hours", ...(rowBefore.work_hours == null ? ["work_hours"] : [])],
  });
  await flushPersistence(null);
  revalidatePath(`/projects/${projectId}/schedule`);
  return { ok: true, assignments: out(), tasks: taskOut(), dateChanges };
}
