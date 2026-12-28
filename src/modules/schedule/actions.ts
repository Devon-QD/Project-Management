"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import { addDaysIso, cpmDayLinks, durationDays } from "@/lib/schedule/cpm";
import { deadlineDate } from "@/lib/schedule/deadline";
import { hasTimes, isHourLag } from "@/lib/schedule/part-day";
import { isOutOfPlan, tzDateIso } from "@/lib/schedule/progress";
import {
  LEVEL_BASES,
  LEVEL_MODES,
  levelResources,
  type LevelBasis,
  type LevelBooking,
  type LevelProtected,
  type LevelResult,
  type LevelTask,
} from "@/lib/schedule/leveling";
import { LEVEL_ORDERS, type LevelOrder } from "@/lib/schedule/level-priority";
import { workingDayTest, workingHoursTest } from "@/lib/schedule/overallocation";
import { packOverallocation } from "@/lib/schedule/overallocation-pack";
import { intervalOverallocation, overviewResult } from "@/lib/schedule/load-intervals";
import type { TaskSegment } from "@/lib/schedule/segments";
import { spreadAssignment } from "@/lib/schedule/timephased";
import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import { hasPermission, requirePermission } from "@/lib/permissions/check";
import { canViewProject, canWriteProject } from "@/lib/permissions/project-acl";
import { requireSession } from "@/modules/auth/actions";
import { getProject, listProjects } from "@/modules/projects/store";
import { createBaseline, listBaselines } from "@/modules/schedule/baselines";
import { baselineFigures } from "@/modules/schedule/baseline-figures";
import { contractDeadlineDates } from "@/modules/schedule/deadlines";
import { projectStatusDate } from "@/modules/schedule/part-day-server";
import { projectCpm } from "@/modules/schedule/project-cpm";
import { ganttFields } from "@/modules/custom-fields/compute";
import {
  getCalendar,
  listAssignments,
  listAssignmentsForProjects,
  listResources,
  listResourcesForProjects,
  memoTaskWorkCalendar,
  overallocCalendars,
  projectWorkCalendar,
  taskCalendarRow,
  taskWorkCalendar,
  withTypedDays,
} from "@/modules/schedule/import/store";
import {
  discardScenario,
  ensureDraftScenario,
  getDraftScenario,
  overlayForScenario,
  setScenarioDate,
  type ScenarioOverlay,
} from "@/modules/schedule/scenario-store";
import { segmentsByTask, setTaskSegments } from "@/modules/schedule/segments-store";
import { autoInputFor, isAutoLeaf, projectLinkWarnings, summaryIds } from "@/modules/schedule/auto-reschedule";
import { autoSchedule } from "@/lib/schedule/auto-schedule";
import { CLEAR_LEVEL_SCENARIO_NAME, LEVEL_SCENARIO_NAME } from "@/modules/schedule/scenario-names";
import { countWorkingDays, workingDayAxis } from "@/lib/working-days";
import { changeTaskDatesAction } from "@/modules/tasks/actions";
import { atRiskReason } from "@/modules/tasks/activity";
import {
  getTask,
  listDateChanges,
  listStatusUpdates,
  listTasks,
  type Task,
} from "@/modules/tasks/store";

export async function getGanttAction(projectId: string, opts?: { fields?: boolean }) {
  const session = await requireSession();
  await requirePermission(session, "schedule.view", { projectId });
  await reloadSqlCollections(
    new Set([
      "tasks",
      "task_dependencies",
      "task_checklist_items",
      "task_status_updates",
      "task_risk_episodes",
      "task_segments",
      // A baseline just saved on another worker (1.38): its number shows in Save baseline.
      "schedule_baselines",
    ]),
    { force: true }
  );
  const tasks = listTasks(projectId);
  // Flagged tasks only: "status pulse" or "late delivery" for the hover card.
  const atRiskReasons: Record<string, string> = {};
  for (const t of tasks) {
    if (t.at_risk !== true) continue;
    const reason = atRiskReason(t, listStatusUpdates(t.id)[0] ?? null);
    if (reason) atRiskReasons[t.id] = reason;
  }
  /** Tasks generated from a contract deadline work to its date ("from contract"). */
  const contractDeadlines = contractDeadlineDates(tasks);
  const cpm = projectCpm(projectId, tasks, contractDeadlines);
  // Peaks and weekly worst days by intervals (1.48.0): the Gantt never drew
  // the day cells (about 0.5 s and 3.1 MB on a 5,000-task, 350-resource programme).
  const load = intervalOverallocation({
    tasks,
    resources: listResources(projectId),
    assignments: withTypedDays(listAssignments(projectId), [projectId]),
    calendars: overallocCalendars(),
  });
  return {
    tasks,
    cpm,
    // Dates, number and kept figures; the cost by day stays on the server (1.38).
    baselines: listBaselines(projectId).map((b) => ({
      ...b,
      costs: null,
      tasks: b.tasks.map((t) => ({ id: t.id, start_date: t.start_date, end_date: t.end_date })),
    })),
    workCalendar: projectWorkCalendar(projectId),
    /** Packed for the wire, without day cells (1.48.0); unpack, then read with resourcePeaks / weeklyLoad. */
    overallocation: packOverallocation(overviewResult(load.summary)),
    atRiskReasons,
    contractDeadlines,
    /** Split tasks' pieces by task id (lib/schedule/segments.ts). */
    segments: Object.fromEntries(segmentsByTask([projectId])) as Record<string, TaskSegment[]>,
    /** Custom task fields with values worked out now (formulas are never stored). */
    fields: opts?.fields === false ? null : ganttFields(projectId, tasks, { cpm, contractDeadlines }),
    /** Links a task's dates break (manual tasks), with Respect links' dates. */
    linkWarnings: projectLinkWarnings(projectId, tasks),
    /** The project's "new tasks are" setting (1.23). */
    defaultScheduleMode: getProject(projectId)?.default_schedule_mode ?? null,
    /** Part-day scheduling (1.25): the Hours zoom and part-day bars. */
    partDay: getProject(projectId)?.part_day_scheduling === true,
  };
}

/** Gantt drag: shift start, keep duration. Same audited path as other date edits. */
export async function rescheduleTaskAction(input: {
  taskId: string;
  start_date: string;
  version: number;
  reason: string;
}) {
  const task = getTask(input.taskId);
  if (!task)
    return {
      ok: false as const,
      error: "not_found",
      message: "Task not found.",
    };
  let end = addDaysIso(input.start_date, durationDays(task.start_date, task.end_date));
  if (isAutoLeaf(task, listTasks(task.project_id)) && task.start_date && task.end_date) {
    // An automatic task keeps its working days on its calendar.
    const cal = taskWorkCalendar(task.project_id, task.calendar_id);
    const days = Math.max(1, countWorkingDays(task.start_date.slice(0, 10), task.end_date.slice(0, 10), cal));
    const axis = workingDayAxis(input.start_date, cal);
    end = axis.at(axis.index(input.start_date) + days - 1);
  }
  return changeTaskDatesAction({
    taskId: input.taskId,
    version: input.version,
    start_date: input.start_date,
    end_date: end,
    reason: input.reason,
    source: "gantt",
  });
}

/** Gantt edge drag: change only the start or only the finish. */
export async function resizeTaskDatesAction(input: {
  taskId: string;
  start_date: string;
  end_date: string;
  version: number;
  reason: string;
}) {
  if (input.end_date < input.start_date) {
    return {
      ok: false as const,
      error: "invalid",
      message: "Finish cannot be before start.",
    };
  }
  return changeTaskDatesAction({
    taskId: input.taskId,
    version: input.version,
    start_date: input.start_date,
    end_date: input.end_date,
    reason: input.reason,
    source: "gantt",
  });
}

/**
 * Save baseline: each task's dates, duration, work and cost, and the cost by
 * day (1.38), optionally as one of Project's numbered baselines (0–10).
 */
export async function saveBaselineAction(projectId: string, name: string, slot: number | null = null) {
  const session = await requireSession();
  await requirePermission(session, "schedule.manage", { projectId });
  if (slot != null && !(Number.isInteger(slot) && slot >= 0 && slot <= 10)) {
    return { ok: false as const, error: "invalid", message: "Pick Baseline, or Baseline 1 to 10." };
  }
  const label = (typeof name === "string" ? name.trim() : "").slice(0, 120) || "Baseline";
  await reloadSqlCollections(
    new Set(["tasks", "task_dependencies", "schedule_assignments", "schedule_resources", "schedule_resource_rates", "schedule_baselines"]),
    { force: true }
  );
  const tasks = listTasks(projectId);
  const figures = baselineFigures(projectId, tasks, { today: projectStatusDate(projectId).slice(0, 10) });
  const baseline = createBaseline(projectId, label, tasks, { figures, slot });
  await logAudit({
    session,
    org_id: session.org_id,
    action: "baseline_created",
    entity_type: "project",
    entity_id: projectId,
    entity_label: baseline.name,
    project_id: projectId,
  });
  // Written before the reply (1.39.0): a Gantt refresh served by another
  // worker reloads baselines from the database, and showed the number this
  // one took as free when it got there first.
  await flushPersistence(null);
  return {
    ok: true as const,
    baseline: {
      ...baseline,
      costs: null,
      tasks: baseline.tasks.map((t) => ({ id: t.id, start_date: t.start_date, end_date: t.end_date })),
    },
  };
}

// ------------------------------------------------------------ levelling

const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2027-02-01");

const levelSchema = z
  .object({
    projectId: z.string().min(1),
    mode: z.enum(LEVEL_MODES),
    from: isoDay.nullish().or(z.literal("")),
    to: isoDay.nullish().or(z.literal("")),
    resourceIds: z.array(z.string().min(1)).max(1000).nullish(),
    split: z.boolean().nullish(),
    minPieceDays: z.number().int().min(1).max(60).nullish(),
    maxSplits: z.number().int().min(1).max(10).nullish(),
    order: z.enum(LEVEL_ORDERS).nullish(),
    basis: z.enum(LEVEL_BASES).nullish(),
  })
  .refine((d) => !d.from || !d.to || d.from <= d.to, {
    message: "The end of the levelling dates is before the start.",
    path: ["to"],
  });


function dayOf(value: string | Date | null | undefined): string | null {
  if (value == null) return null;
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString().slice(0, 10) : null;
  }
  const s = String(value);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

/** A task's links for levelling: whole-day lags, and an hour lag's hours (1.42). */
function levelLinks(deps: Task["dependencies"]): LevelTask["links"] {
  const list = Array.isArray(deps) ? deps : [];
  const day = cpmDayLinks(list);
  return day.map((l, i) => {
    const d = list[i]!;
    return isHourLag(d) && typeof d.lag_hours === "number" ? { ...l, hours: d.lag_hours } : l;
  });
}

function levelTask(
  t: Task,
  calFor: ReturnType<typeof memoTaskWorkCalendar>,
  contractDeadlines: Record<string, string>,
  pieces: Map<string, TaskSegment[]>
): LevelTask {
  return {
    id: t.id,
    title: t.title,
    start: dayOf(t.start_date),
    finish: dayOf(t.end_date),
    parent_id: t.parent_id,
    calendar: calFor(t.calendar_id),
    ownCalendar: Boolean(t.calendar_id && getCalendar(t.calendar_id)),
    hoursPerDay: taskCalendarRow(t.project_id, t.calendar_id)?.hours_per_day ?? null,
    // Day by day moves whole working days: an hour lag counts as its whole
    // days. Hour by hour (1.42) uses `hours` exactly.
    links: levelLinks(t.dependencies),
    constraint_type: t.constraint_type ?? null,
    constraint_date: dayOf(t.constraint_date),
    priority: t.priority,
    level_priority: t.level_priority ?? null,
    // An inactive task (1.45) books no one and is not levelled, as N/A.
    status: t.inactive ? "na" : t.status,
    progress: t.progress,
    actual_start: dayOf(t.actual_start),
    milestone: t.milestone ?? null,
    date_locked: t.date_locked ?? null,
    contract_deadline_id: t.contract_deadline_id ?? null,
    is_time_bar: t.is_time_bar ?? null,
    deadline: deadlineDate(t, contractDeadlines),
    segments: pieces.get(t.id) ?? null,
    start_time: t.start_time ?? null,
    end_time: t.end_time ?? null,
  };
}

/**
 * Days the people on this project are booked on the organisation's other
 * projects (same directory person = same `user_id`, as `foldOrgResources`
 * pools them). A project the user cannot open is named "another project".
 */
function otherProjectBookings(
  session: Awaited<ReturnType<typeof requireSession>>,
  projectId: string,
  userIds: Set<string>,
  fromDay: string | null
): LevelBooking[] {
  if (!userIds.size) return [];
  const projects = listProjects().filter(
    (p) => p.org_id === session.org_id && p.id !== projectId
  );
  if (!projects.length) return [];
  const projectById = new Map(projects.map((p) => [p.id, p]));
  const resources = listResourcesForProjects(projects.map((p) => p.id)).filter(
    (r) => r.user_id && userIds.has(r.user_id) && (!r.type || r.type === "work")
  );
  if (!resources.length) return [];
  const resById = new Map(resources.map((r) => [r.id, r]));
  const assignments = withTypedDays(
    listAssignmentsForProjects(projects.map((p) => p.id)).filter((a) => resById.has(a.resource_id)),
    projects.map((p) => p.id)
  );
  const calendars = overallocCalendars();
  const tasks = new Map<string, Task | null>();
  const out: LevelBooking[] = [];
  for (const a of assignments) {
    if (!tasks.has(a.task_id)) tasks.set(a.task_id, getTask(a.task_id));
    const t = tasks.get(a.task_id);
    if (!t || isOutOfPlan(t)) continue;
    const start = dayOf(t.start_date) ?? dayOf(t.end_date);
    const end = dayOf(t.end_date) ?? start;
    if (!start || !end || (fromDay && end < fromDay)) continue;
    const res = resById.get(a.resource_id)!;
    const project = projectById.get(t.project_id);
    const visible = project && canViewProject(session, project.id);
    const taskRef = { id: t.id, start_date: start, end_date: end, calendar_id: t.calendar_id, project_id: t.project_id };
    const timed = Boolean(t.start_time || t.end_time);
    const spread = spreadAssignment(
      { units: a.units, work_hours: a.work_hours, contour: a.contour, days: a.days, overtime_hours: a.overtime_hours },
      {
        start,
        finish: end,
        segments: calendars.segments?.(taskRef) ?? null,
        start_time: t.start_time ?? null,
        end_time: t.end_time ?? null,
      },
      { hoursPerDay: calendars.hoursPerDay?.(taskRef) ?? null },
      {
        works: workingDayTest(taskRef, res, calendars),
        hoursOn: workingHoursTest(taskRef, res, calendars),
        timesCalendar: timed
          ? ((t.calendar_id ? calendars.byId(t.calendar_id) : null) ?? calendars.projectDefault(taskRef))
          : null,
      }
    );
    for (const day of spread.days) {
      if (day.offCalendar) continue;
      out.push({
        user_id: res.user_id!,
        date: day.date,
        units: day.units,
        title: visible ? t.title : "a task",
        project: visible ? `${project.code} · ${project.name}` : "another project",
      });
    }
  }
  return out;
}

export type LevelProjectResponse =
  | {
      ok: true;
      result: LevelResult;
      /** The draft holding the preview; null when nothing moves or the user can't apply. */
      scenarioId: string | null;
      overlay: ScenarioOverlay[];
      /** schedule.manage: may Apply / Discard the preview. */
      canApply: boolean;
      /** Tasks an earlier what-if overlay had moved, now replaced. */
      replaced: number;
      /** Clear levelling: automatic tasks whose levelling delay goes. */
      cleared?: number;
    }
  | { ok: false; error: string };

/**
 * Where the levelling dialog starts (1.42): hour by hour when the project
 * has part-day tasks (a start or finish time), else day by day.
 */
export async function levelDefaultsAction(input: { projectId: string }): Promise<{ basis: LevelBasis }> {
  const session = await requireSession();
  const project = getProject(input.projectId);
  if (!project || project.org_id !== session.org_id) return { basis: "day" };
  await requirePermission(session, "schedule.view", { projectId: input.projectId });
  return { basis: listTasks(input.projectId).some((t) => hasTimes(t)) ? "hour" : "day" };
}

/**
 * Level this project's resources and put the result in the what-if draft
 * (stored dates unchanged). Apply = `promoteWhatIfAction` (audited date
 * change per task); Discard = `discardWhatIfAction`.
 */
export async function levelProjectAction(input: {
  projectId: string;
  mode: (typeof LEVEL_MODES)[number];
  from?: string | null;
  to?: string | null;
  resourceIds?: string[] | null;
  /** Let levelling split tasks (off by default). */
  split?: boolean | null;
  minPieceDays?: number | null;
  maxSplits?: number | null;
  /** Levelling order (1.41): "standard" (default) or "priority". */
  order?: LevelOrder | null;
  /** Look for over-allocations day by day (default) or hour by hour (1.42). */
  basis?: LevelBasis | null;
}): Promise<LevelProjectResponse> {
  const session = await requireSession();
  const parsed = levelSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the levelling options." };
  }
  const { projectId, mode } = parsed.data;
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
  await reloadSqlCollections(new Set(["tasks", "task_dependencies"]), { force: true });
  await reloadSqlCollections(
    new Set([
      "schedule_calendars",
      "schedule_resources",
      "schedule_assignments",
      "schedule_assignment_days",
      "schedule_scenarios",
      "schedule_scenario_dates",
      "task_segments",
    ])
  );

  const from = parsed.data.from || null;
  const to = parsed.data.to || null;
  const calFor = memoTaskWorkCalendar(projectId);
  const projectTasks = listTasks(projectId);
  const contractDeadlines = contractDeadlineDates(projectTasks);
  const pieces = segmentsByTask([projectId]);
  const tasks = projectTasks.map((t) => levelTask(t, calFor, contractDeadlines, pieces));
  const calendars = overallocCalendars();
  const resources = listResources(projectId).map((r) => ({
    id: r.id,
    name: r.name,
    type: r.type,
    msp_uid: r.msp_uid,
    max_units: r.max_units,
    availability: r.availability ?? null,
    user_id: r.user_id,
    calendar: r.calendar_id ? calendars.byId(r.calendar_id) : null,
  }));
  const userIds = new Set(
    resources
      .filter((r) => r.user_id && (!r.type || r.type === "work"))
      .map((r) => r.user_id!)
  );
  const earliest =
    from ??
    tasks
      .map((t) => t.start)
      .filter((d): d is string => Boolean(d))
      .sort()[0] ??
    null;
  const result = levelResources({
    tasks,
    resources,
    assignments: withTypedDays(listAssignments(projectId), [projectId]).map((a) => ({
      task_id: a.task_id,
      resource_id: a.resource_id,
      units: a.units,
      work_hours: a.work_hours,
      contour: a.contour,
      days: a.days,
      overtime_hours: a.overtime_hours,
    })),
    bookings: otherProjectBookings(session, projectId, userIds, earliest),
    projectCalendar: projectWorkCalendar(projectId),
    options: {
      mode,
      from,
      to,
      resourceIds: parsed.data.resourceIds ?? null,
      split: Boolean(parsed.data.split),
      minPieceDays: parsed.data.minPieceDays ?? null,
      maxSplits: parsed.data.maxSplits ?? null,
      order: parsed.data.order ?? "standard",
      basis: parsed.data.basis ?? "day",
      // Work up to today is in the past: never paused.
      statusDate: tzDateIso(),
    },
  });

  // Preview in the what-if draft, for people who can also apply or discard it.
  const canApply = hasPermission(session, "schedule.manage", { projectId });
  let scenarioId: string | null = null;
  let overlay: ScenarioOverlay[] = [];
  let replaced = 0;
  if (canApply && result.moves.length) {
    const existing = getDraftScenario({ org_id: session.org_id, project_id: projectId });
    if (existing) {
      replaced = overlayForScenario(existing.id).filter((o) => o.wouldMove).length;
      discardScenario(existing.id);
    }
    const scenario = ensureDraftScenario({
      org_id: session.org_id,
      project_id: projectId,
      created_by: session.sub,
      name: LEVEL_SCENARIO_NAME,
    });
    for (const m of result.moves) {
      setScenarioDate({
        scenario_id: scenario.id,
        task_id: m.taskId,
        start_date: m.to.start,
        end_date: m.to.finish,
        // Hour by hour (1.42): the new times go with the dates.
        ...(m.to.startTime !== undefined ? { start_time: m.to.startTime ?? null, end_time: m.to.finishTime ?? null } : {}),
      });
      // Levelling paused it: the draft holds its pieces (Apply sets them).
      const task = m.segments ? getTask(m.taskId) : null;
      if (task && m.segments) setTaskSegments(task, m.segments, scenario.id);
    }
    scenarioId = scenario.id;
    overlay = overlayForScenario(scenario.id);
    await flushPersistence(null);
    revalidatePath(`/projects/${projectId}/schedule`);
  }
  return { ok: true, result, scenarioId, overlay, canApply, replaced };
}

const CLEAR_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const clearDayLabel = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${CLEAR_MONTHS[(m ?? 1) - 1]} ${y}`;
};

/**
 * Clear levelling (1.41), as Project's Clear Leveling, previewed in the
 * what-if draft first:
 * - automatic tasks lose their levelling delay and follow their links;
 * - a task whose last date change was levelling goes back to the dates
 *   before it (its date history says what they were);
 * - pauses levelling added are taken out, keeping the task's working days
 *   (a task with pauses set by hand as well keeps them all, and is listed).
 * Apply = `promoteWhatIfAction`, which clears the delays and reschedules.
 */
export async function clearLevellingAction(input: { projectId: string }): Promise<LevelProjectResponse> {
  const session = await requireSession();
  const projectId = typeof input?.projectId === "string" ? input.projectId : "";
  const project = projectId ? getProject(projectId) : null;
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
  await reloadSqlCollections(new Set(["tasks", "task_dependencies", "task_date_changes"]), { force: true });
  await reloadSqlCollections(
    new Set(["schedule_calendars", "schedule_scenarios", "schedule_scenario_dates", "task_segments"])
  );

  const tasks = listTasks(projectId);
  const summaries = summaryIds(tasks);
  const pieces = segmentsByTask([projectId]);
  const calFor = memoTaskWorkCalendar(projectId);
  const kept: LevelProtected[] = [];
  /** Manual tasks back to their dates before levelling. */
  const back = new Map<string, { start: string; finish: string }>();
  /** Tasks whose pauses all came from levelling: their working days, kept whole. */
  const unpause = new Map<string, number>();
  for (const t of tasks) {
    if (summaries.has(t.id)) continue;
    const segs = pieces.get(t.id) ?? [];
    const levelPauses = segs.slice(1).some((g) => g.source === "leveling");
    if (levelPauses) {
      if (segs.slice(1).some((g) => g.source !== "leveling")) {
        kept.push({ taskId: t.id, title: t.title, why: "Has pauses set by hand as well" });
        continue;
      }
      const cal = calFor(t.calendar_id);
      unpause.set(
        t.id,
        segs.reduce((n, g) => n + countWorkingDays(g.start, g.finish, cal), 0)
      );
    }
    // Manual or automatic: an automatic task with no links keeps its own
    // start as its anchor, so levelling's move is undone the same way.
    const changes = listDateChanges(t.id);
    const k = changes.findIndex((c) => c.reason.startsWith(LEVEL_SCENARIO_NAME));
    if (k < 0) continue;
    const last = changes[k]!;
    const start = dayOf(last.old_start);
    const finish = dayOf(last.old_due);
    if (!start || !finish) continue;
    if (k > 0 || dayOf(last.new_start) !== dayOf(t.start_date) || dayOf(last.new_due) !== dayOf(t.end_date)) {
      // Someone moved it since: theirs stands. (Automatic tasks follow their
      // links again anyway once the delays go.)
      if (t.schedule_mode !== "auto") kept.push({ taskId: t.id, title: t.title, why: "Moved again since levelling" });
      continue;
    }
    if (t.date_locked) {
      kept.push({ taskId: t.id, title: t.title, why: "Dates locked" });
      continue;
    }
    back.set(t.id, { start, finish });
  }
  const delayed = tasks.filter(
    (t) => !summaries.has(t.id) && t.schedule_mode === "auto" && (t.leveling_delay ?? 0) > 0
  );
  const cleared = tasks.map((t) => {
    const b = back.get(t.id);
    if (b) return { ...t, start_date: b.start, end_date: b.finish };
    if ((t.leveling_delay ?? 0) > 0) return { ...t, leveling_delay: null };
    return t;
  });
  const auto = tasks.some((t) => t.schedule_mode === "auto")
    ? autoSchedule(autoInputFor(projectId, cleared))
    : null;
  const delayOf = new Map(delayed.map((t) => [t.id, t.leveling_delay ?? 0]));

  const moves: LevelResult["moves"] = [];
  for (const t of tasks) {
    if (summaries.has(t.id)) continue;
    const from = { start: dayOf(t.start_date), finish: dayOf(t.end_date) };
    if (!from.start || !from.finish) continue;
    const b = back.get(t.id);
    const placed = b ?? (t.schedule_mode === "auto" ? auto?.dates[t.id] : null) ?? null;
    let to = placed ? { start: placed.start.slice(0, 10), finish: placed.finish.slice(0, 10) } : { ...from } as { start: string; finish: string };
    const work = unpause.get(t.id);
    if (work != null) {
      // Pauses out: the same working days from its start, in one piece.
      const axis = workingDayAxis(to.start, calFor(t.calendar_id));
      to = { start: to.start, finish: axis.at(axis.index(to.start) + Math.max(1, work) - 1) };
    }
    if (to.start === from.start && to.finish === from.finish && work == null) continue;
    const delay = delayOf.get(t.id);
    const reason = b
      ? `Back to its dates before levelling (${clearDayLabel(b.start)} – ${clearDayLabel(b.finish)})`
      : delay
        ? `Levelling delay of ${delay} working day${delay === 1 ? "" : "s"} cleared`
        : work != null
          ? "Pauses levelling added are taken out"
          : "Follows its links once the levelling delays are cleared";
    moves.push({
      taskId: t.id,
      title: t.title,
      from: from as { start: string; finish: string },
      to,
      days: 0,
      cause: "logic",
      resourceId: null,
      resourceName: null,
      blockedById: null,
      blockedByTitle: null,
      waitsForId: null,
      waitsForTitle: null,
      reason: work != null && (b || delay) ? `${reason}; pauses levelling added are taken out` : reason,
    });
  }
  const leafFinish = (list: { finish: string | null }[]) =>
    list.map((x) => x.finish).filter((d): d is string => Boolean(d)).sort().at(-1) ?? null;
  const before = leafFinish(tasks.filter((t) => !summaries.has(t.id)).map((t) => ({ finish: dayOf(t.end_date) })));
  const movedTo = new Map(moves.map((m) => [m.taskId, m.to.finish]));
  const after = leafFinish(
    tasks.filter((t) => !summaries.has(t.id)).map((t) => ({ finish: movedTo.get(t.id) ?? dayOf(t.end_date) }))
  );
  const pcal = projectWorkCalendar(projectId);
  const finishDays =
    before && after && before !== after
      ? (after > before ? 1 : -1) *
        (countWorkingDays(after > before ? before : after, after > before ? after : before, pcal) - 1)
      : 0;
  const result: LevelResult = {
    mode: "allow_finish",
    moves,
    conflicts: [],
    protected: kept,
    finish: { before, after, days: finishDays },
    resources: [],
  };

  const canApply = hasPermission(session, "schedule.manage", { projectId });
  let scenarioId: string | null = null;
  let overlay: ScenarioOverlay[] = [];
  let replaced = 0;
  if (canApply && (moves.length || delayed.length)) {
    const existing = getDraftScenario({ org_id: session.org_id, project_id: projectId });
    if (existing) {
      replaced = overlayForScenario(existing.id).filter((o) => o.wouldMove).length;
      discardScenario(existing.id);
    }
    const scenario = ensureDraftScenario({
      org_id: session.org_id,
      project_id: projectId,
      created_by: session.sub,
      name: CLEAR_LEVEL_SCENARIO_NAME,
    });
    for (const m of moves) {
      setScenarioDate({ scenario_id: scenario.id, task_id: m.taskId, start_date: m.to.start, end_date: m.to.finish });
    }
    scenarioId = scenario.id;
    overlay = overlayForScenario(scenario.id);
    await flushPersistence(null);
    revalidatePath(`/projects/${projectId}/schedule`);
  }
  return { ok: true, result, scenarioId, overlay, canApply, replaced, cleared: delayed.length };
}
