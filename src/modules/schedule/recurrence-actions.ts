"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import { emitEvent } from "@/lib/events/emit";
import { CONFLICT_MESSAGE } from "@/lib/live/types";
import { hasPermission, requirePermission } from "@/lib/permissions/check";
import { canViewProject, canWriteProject } from "@/lib/permissions/project-acl";
import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import { tzDateIso } from "@/lib/schedule/progress";
import {
  KEEP_REASON_WORDS,
  formatRecurrenceDate,
  generateOccurrences,
  looksLikeMeeting,
  moveText,
  patternText,
  planRecurrenceChange,
  planSummaryText,
  recurrenceProblem,
  rowFromPattern,
  skipText,
  type ExistingOccurrence,
  type RecurrencePattern,
  type RecurrencePlan,
} from "@/lib/schedule/recurrence";
import { requireSession } from "@/modules/auth/actions";
import { taskMarker } from "@/modules/notes/action-items";
import {
  addNoteTaskLink,
  createMeetingNote,
  getMeetingNote,
  noteLinkForTask,
} from "@/modules/notes/store";
import { listProjectInputRequests } from "@/modules/input-requests/store";
import {
  autoWbsNumberingEnabled,
  getProject,
  listProjectMembers,
} from "@/modules/projects/store";
import {
  addAssignment,
  listAssignments,
  listResources,
  setTaskAssignments,
} from "@/modules/schedule/import/store";
import {
  RECURRENCE_TITLE_MAX,
  recurrencePatternSchema,
  type PreviewOccurrence,
  type RecurrenceEditorData,
  type RecurrencePreview,
  type RecurrenceView,
} from "@/modules/schedule/recurrence-model";
import {
  createRecurrence,
  getRecurrence,
  recurrenceCalendarFor,
  recurrencePattern,
  updateRecurrence,
  type TaskRecurrence,
} from "@/modules/schedule/recurrence-store";
import {
  changeTaskDates,
  createTask,
  deleteTask,
  getTask,
  listCommentsForTasks,
  listProjectStatusUpdates,
  listTasks,
  updateTask,
  type Task,
} from "@/modules/tasks/store";

type Session = Awaited<ReturnType<typeof requireSession>>;

/** Everything a series reads, fresh from SQL (other workers may have written). */
const SERIES_KEYS = [
  "tasks",
  "task_dependencies",
  "task_checklist_items",
  "task_date_changes",
  "task_status_events",
  "task_comments",
  "task_status_updates",
  "task_risk_episodes",
  "input_requests",
  "task_recurrences",
  "meeting_notes",
  "meeting_note_task_links",
  "schedule_calendars",
  "schedule_resources",
  "schedule_assignments",
];

async function freshSeries() {
  await reloadSqlCollections(new Set(SERIES_KEYS), { force: true });
}

/** Lists in a preview stop here; the counts still say how many there are. */
const PREVIEW_LIST_MAX = 60;

/** The project calendar with its holiday names (occurrences run on it). */
function projectCalendar(projectId: string) {
  return recurrenceCalendarFor(projectId);
}

function seriesTasks(recurrenceId: string, projectId: string): Task[] {
  return listTasks(projectId).filter(
    (t) => t.recurrence_id === recurrenceId && t.occurrence_index != null
  );
}

/** Occurrences as the planner sees them: what locks each one. */
function existingOccurrences(rec: TaskRecurrence): ExistingOccurrence[] {
  const occ = seriesTasks(rec.id, rec.project_id);
  const ids = new Set(occ.map((t) => t.id));
  const active = new Set<string>();
  for (const c of listCommentsForTasks(ids)) active.add(c.task_id);
  for (const u of listProjectStatusUpdates(rec.project_id)) if (ids.has(u.task_id)) active.add(u.task_id);
  for (const r of listProjectInputRequests(rec.project_id)) if (ids.has(r.task_id)) active.add(r.task_id);
  const linked = new Set<string>();
  for (const t of listTasks(rec.project_id)) {
    for (const d of t.dependencies ?? []) if (ids.has(d.depends_on_task_id)) linked.add(d.depends_on_task_id);
  }
  return occ.map((t) => ({
    id: t.id,
    title: t.title,
    index: t.occurrence_index ?? null,
    start: t.start_date?.slice(0, 10) ?? null,
    finish: (t.end_date ?? t.start_date)?.slice(0, 10) ?? null,
    status: t.status,
    progress: t.progress ?? 0,
    actualStart: t.actual_start ?? null,
    actualFinish: t.actual_finish ?? null,
    hasActivity: active.has(t.id),
    hasSuccessors: linked.has(t.id),
    hasNote: Boolean(noteLinkForTask(t.id)),
  }));
}

function previewOf(plan: RecurrencePlan, pattern: RecurrencePattern): RecurrencePreview {
  const held = plan.keep.filter((k) => k.reason !== "unchanged");
  const cap = <T,>(xs: T[]) => xs.slice(0, PREVIEW_LIST_MAX);
  const adds: PreviewOccurrence[] = plan.add.map((a) => ({
    title: a.title,
    start: a.start,
    finish: a.finish,
    note: a.moved ? moveText(a.moved) : null,
  }));
  return {
    summary: planSummaryText(plan),
    pattern: patternText(pattern),
    adds: cap(adds),
    removes: cap(plan.remove.map((r) => ({ id: r.id, title: r.title, start: r.start }))),
    keeps: cap(
      held.map((k) => ({
        id: k.id,
        title: k.title,
        start: k.start,
        reason: KEEP_REASON_WORDS[k.reason],
        reasonKey: k.reason,
      }))
    ),
    unchanged: plan.keep.length - held.length,
    moves: cap(plan.moves.map((m) => `${formatRecurrenceDate(m.from)} → ${moveText(m)}`)),
    skipped: cap(plan.skipped.map(skipText)),
    truncated: plan.truncated,
    span: plan.span,
    counts: { adds: plan.add.length, removes: plan.remove.length, keeps: held.length },
  };
}

function viewOf(rec: TaskRecurrence): RecurrenceView {
  const summary = getTask(rec.summary_task_id);
  const pattern = recurrencePattern(rec);
  return {
    id: rec.id,
    version: rec.version,
    summaryTaskId: rec.summary_task_id,
    title: summary?.title ?? "Recurring task",
    pattern,
    patternText: patternText(pattern),
    resourceIds: rec.resource_ids.filter((id) => listResources(rec.project_id).some((r) => r.id === id)),
    occurrences: seriesTasks(rec.id, rec.project_id)
      .sort(
        (a, b) =>
          (a.start_date ?? "").localeCompare(b.start_date ?? "") ||
          (a.occurrence_index ?? 0) - (b.occurrence_index ?? 0)
      )
      .map((t) => ({
        id: t.id,
        title: t.title,
        index: t.occurrence_index ?? null,
        start: t.start_date?.slice(0, 10) ?? null,
        finish: (t.end_date ?? t.start_date)?.slice(0, 10) ?? null,
        status: t.status,
        progress: t.progress ?? 0,
      })),
  };
}

function canEditSchedule(session: Session, projectId: string) {
  return hasPermission(session, "schedule.edit", { projectId }) && canWriteProject(session, projectId);
}

async function requireScheduleEdit(session: Session, projectId: string) {
  await requirePermission(session, "schedule.edit", {
    projectId,
    entityType: "project",
    entityId: projectId,
  });
  return canWriteProject(session, projectId);
}

// ------------------------------------------------------------- read

/** The drawer's recurrence section: the series a task heads or belongs to. */
export async function getRecurrenceEditorAction(taskId: string): Promise<RecurrenceEditorData | null> {
  const session = await requireSession();
  await freshSeries();
  const task = getTask(taskId);
  if (!task || task.org_id !== session.org_id) return null;
  await requirePermission(session, "tasks.view", { projectId: task.project_id });
  const rec = task.recurrence_id ? getRecurrence(task.recurrence_id) : null;
  const { name } = projectCalendar(task.project_id);
  return {
    recurrence: rec && getTask(rec.summary_task_id) ? viewOf(rec) : null,
    occurrenceIndex: task.occurrence_index ?? null,
    resources: listResources(task.project_id).map((r) => ({ id: r.id, name: r.name, type: r.type })),
    canEdit: canEditSchedule(session, task.project_id),
    today: tzDateIso(),
    calendarName: name,
  };
}

/** Resources and permissions for "New recurring task" on the schedule. */
export async function getNewRecurrenceSetupAction(projectId: string) {
  const session = await requireSession();
  const project = getProject(projectId);
  if (!project || project.org_id !== session.org_id || !canViewProject(session, projectId)) {
    return { ok: false as const, error: "Project not found." };
  }
  await requirePermission(session, "schedule.view", { projectId });
  await reloadSqlCollections(new Set(["schedule_calendars", "schedule_resources"]));
  return {
    ok: true as const,
    resources: listResources(projectId).map((r) => ({ id: r.id, name: r.name, type: r.type })),
    canEdit: canEditSchedule(session, projectId),
    today: tzDateIso(),
    calendarName: projectCalendar(projectId).name,
  };
}

const previewSchema = z.object({
  projectId: z.string().uuid(),
  recurrenceId: z.string().uuid().nullable().optional(),
  title: z.string().trim().max(RECURRENCE_TITLE_MAX).optional(),
  pattern: recurrencePatternSchema,
});

/**
 * What saving a pattern would do, before anything is saved: for a new
 * series the occurrences it makes; for an existing one "Adds 3, removes 2,
 * keeps 6 (started)" with every holiday move explained.
 */
export async function previewRecurrenceAction(
  input: z.input<typeof previewSchema>
): Promise<{ ok: true; preview: RecurrencePreview } | { ok: false; error: string }> {
  const session = await requireSession();
  const parsed = previewSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the pattern." };
  const { projectId, recurrenceId, pattern } = parsed.data;
  const project = getProject(projectId);
  if (!project || project.org_id !== session.org_id || !canViewProject(session, projectId)) {
    return { ok: false, error: "Project not found." };
  }
  await requirePermission(session, "schedule.view", { projectId });
  const problem = recurrenceProblem(pattern);
  if (problem) return { ok: false, error: problem };
  await freshSeries();
  const rec = recurrenceId ? getRecurrence(recurrenceId) : null;
  if (recurrenceId && (!rec || rec.project_id !== projectId)) {
    return { ok: false, error: "That recurring task is gone. Close the drawer and reload." };
  }
  const title = parsed.data.title?.trim() || (rec ? getTask(rec.summary_task_id)?.title : null) || "Recurring task";
  const generated = generateOccurrences(pattern, projectCalendar(projectId).calendar);
  const plan = planRecurrenceChange({
    existing: rec ? existingOccurrences(rec) : [],
    generated,
    from: rec ? tzDateIso() : null,
    title,
    previousTitle: rec ? getTask(rec.summary_task_id)?.title : undefined,
  });
  return { ok: true, preview: previewOf(plan, pattern) };
}

// ------------------------------------------------------------- write helpers

function workResources(projectId: string, ids: readonly string[]) {
  const byId = new Map(listResources(projectId).map((r) => [r.id, r]));
  return ids.map((id) => byId.get(id)).filter((r): r is NonNullable<typeof r> => Boolean(r));
}

/** A new occurrence, with the series' default resources at 100%. */
function makeOccurrence(input: {
  session: Session;
  rec: Pick<TaskRecurrence, "id" | "org_id" | "project_id" | "summary_task_id">;
  title: string;
  index: number;
  start: string;
  finish: string;
  resourceIds: readonly string[];
  autoWbs: boolean;
  /** Part-day times (1.25) the series' occurrences already use. */
  times?: { start_time: string | null; end_time: string | null } | null;
}): Task {
  const resources = workResources(input.rec.project_id, input.resourceIds);
  const first = resources[0] ?? null;
  const task = createTask({
    org_id: input.rec.org_id,
    project_id: input.rec.project_id,
    title: input.title,
    parent_id: input.rec.summary_task_id,
    start_date: input.start,
    end_date: input.finish,
    auto_wbs: input.autoWbs,
    recurrence_id: input.rec.id,
    occurrence_index: input.index,
    // The series' times, unless they no longer fit a one-day occurrence.
    ...(input.times &&
    !(
      input.start === input.finish &&
      input.times.start_time &&
      input.times.end_time &&
      input.times.end_time <= input.times.start_time
    )
      ? { start_time: input.times.start_time, end_time: input.times.end_time }
      : {}),
    assignee_id: first?.user_id ?? null,
    assignee_name: first?.name ?? null,
    actor: { id: input.session.sub, name: input.session.full_name },
  });
  for (const r of resources) {
    addAssignment({
      id: crypto.randomUUID(),
      org_id: input.rec.org_id,
      project_id: input.rec.project_id,
      task_id: task.id,
      resource_id: r.id,
      units: 1,
      work_hours: null,
    });
  }
  return task;
}

function sameIds(a: readonly string[], b: readonly string[]) {
  const x = [...new Set(a)].sort();
  const y = [...new Set(b)].sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

function auditPlan(plan: RecurrencePlan) {
  const held = plan.keep.filter((k) => k.reason !== "unchanged");
  return {
    added: plan.add.length,
    removed: plan.remove.length,
    kept: held.length,
    kept_reasons: Object.fromEntries(
      [...new Set(held.map((k) => k.reason))].map((r) => [r, held.filter((k) => k.reason === r).length])
    ),
    unchanged: plan.keep.length - held.length,
    moves: plan.moves.slice(0, 40).map((m) => `${formatRecurrenceDate(m.from)} → ${moveText(m)}`),
    skipped: plan.skipped.slice(0, 40).map(skipText),
  };
}

function revalidateProject(projectId: string) {
  revalidatePath(`/projects/${projectId}/schedule`);
  revalidatePath(`/projects/${projectId}/tasks`);
}

/** Bring the summary's own dates over its occurrences (audited date change). */
function fitSummary(session: Session, summaryId: string, projectId: string, recurrenceId: string, reason: string) {
  const summary = getTask(summaryId);
  if (!summary) return;
  const occ = seriesTasks(recurrenceId, projectId);
  const starts = occ.map((t) => t.start_date?.slice(0, 10)).filter((d): d is string => Boolean(d)).sort();
  const finishes = occ
    .map((t) => (t.end_date ?? t.start_date)?.slice(0, 10))
    .filter((d): d is string => Boolean(d))
    .sort();
  const start = starts[0] ?? null;
  const finish = finishes[finishes.length - 1] ?? null;
  if (!start || !finish) return;
  if (summary.start_date?.slice(0, 10) === start && summary.end_date?.slice(0, 10) === finish) return;
  changeTaskDates({
    taskId: summary.id,
    start_date: start,
    end_date: finish,
    reason,
    source: "drawer",
    actor: { id: session.sub, name: session.full_name },
  });
}

// ------------------------------------------------------------- create

const createSchema = z.object({
  projectId: z.string().uuid(),
  title: z.string().trim().min(1, "Give the recurring task a name.").max(RECURRENCE_TITLE_MAX),
  parentId: z.string().uuid().nullable().optional(),
  pattern: recurrencePatternSchema,
  resourceIds: z.array(z.string().min(1).max(64)).max(20).optional(),
});

export type RecurrenceSaveResult =
  | {
      ok: true;
      recurrenceId: string;
      summary: RecurrencePreview["summary"];
      /** The summary and every live occurrence, as the Gantt and Tasks lists hold them. */
      tasks: Task[];
      removedIds: string[];
    }
  | { ok: false; error: string; conflict?: boolean; preview?: RecurrencePreview };

/**
 * "New recurring task": a summary task plus its occurrences, made in one
 * audited action (schedule.edit). Each occurrence is a normal task.
 */
export async function createRecurringTaskAction(input: z.input<typeof createSchema>): Promise<RecurrenceSaveResult> {
  const session = await requireSession();
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the recurring task." };
  const { projectId, title, parentId, pattern } = parsed.data;
  const project = getProject(projectId);
  if (!project || project.org_id !== session.org_id) return { ok: false, error: "Project not found." };
  if (!(await requireScheduleEdit(session, projectId))) {
    return { ok: false, error: "You can view this project but not change its schedule." };
  }
  const problem = recurrenceProblem(pattern);
  if (problem) return { ok: false, error: problem };
  await freshSeries();
  if (parentId) {
    const parent = getTask(parentId);
    if (!parent || parent.project_id !== projectId) return { ok: false, error: "The parent task is not on this project." };
    if (parent.occurrence_index != null) return { ok: false, error: "An occurrence cannot hold other tasks." };
  }
  const resourceIds = workResources(projectId, parsed.data.resourceIds ?? []).map((r) => r.id);
  const generated = generateOccurrences(pattern, projectCalendar(projectId).calendar);
  const plan = planRecurrenceChange({ existing: [], generated, from: null, title });
  if (!plan.add.length || !plan.span) {
    return { ok: false, error: "That pattern makes no occurrences. Check the dates and the holiday rule." };
  }
  const autoWbs = autoWbsNumberingEnabled(project);
  const recurrenceId = crypto.randomUUID();
  const summary = createTask({
    org_id: session.org_id,
    project_id: projectId,
    title,
    description: patternText(pattern),
    parent_id: parentId ?? null,
    start_date: plan.span.start,
    end_date: plan.span.finish,
    auto_wbs: autoWbs,
    recurrence_id: recurrenceId,
    occurrence_index: null,
    actor: { id: session.sub, name: session.full_name },
  });
  const rec = createRecurrence({
    id: recurrenceId,
    org_id: session.org_id,
    project_id: projectId,
    summary_task_id: summary.id,
    pattern,
    resource_ids: resourceIds,
    actor: { id: session.sub, name: session.full_name },
  });
  for (const a of plan.add) {
    makeOccurrence({ session, rec, title: a.title, index: a.index, start: a.start, finish: a.finish, resourceIds, autoWbs });
  }
  await logAudit({
    session,
    org_id: session.org_id,
    action: "create",
    entity_type: "task_recurrence",
    entity_id: rec.id,
    entity_label: title,
    project_id: projectId,
    after_data: {
      summary_task_id: summary.id,
      title,
      pattern: patternText(pattern),
      ...rowFromPattern(pattern),
      resource_ids: resourceIds,
      ...auditPlan(plan),
    },
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "task.created",
    entity_type: "task",
    entity_id: summary.id,
    project_id: projectId,
    payload: { title, parent_id: summary.parent_id, recurring: true, occurrences: plan.add.length },
  });
  await flushPersistence(null);
  revalidateProject(projectId);
  return {
    ok: true,
    recurrenceId: rec.id,
    summary: planSummaryText(plan),
    tasks: [getTask(summary.id)!, ...seriesTasks(rec.id, projectId)],
    removedIds: [],
  };
}

// ------------------------------------------------------------- change

const updateSchema = z.object({
  recurrenceId: z.string().uuid(),
  version: z.number().int().min(1),
  title: z.string().trim().min(1, "Give the recurring task a name.").max(RECURRENCE_TITLE_MAX).optional(),
  pattern: recurrencePatternSchema,
  resourceIds: z.array(z.string().min(1).max(64)).max(20).optional(),
  /** The counts the person saw in the preview; a different outcome is refused. */
  expected: z
    .object({ adds: z.number().int().min(0), removes: z.number().int().min(0), keeps: z.number().int().min(0) })
    .optional(),
});

/**
 * Change a series' pattern in one audited action (schedule.edit). Only
 * occurrences still in the future and untouched are moved, renumbered or
 * removed; started and finished ones, and their comments and actuals, are
 * left exactly as they are (lib/schedule/recurrence.ts `occurrenceLock`).
 */
export async function updateRecurrenceAction(input: z.input<typeof updateSchema>): Promise<RecurrenceSaveResult> {
  const session = await requireSession();
  const parsed = updateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the pattern." };
  const { recurrenceId, version, pattern, expected } = parsed.data;
  await freshSeries();
  const rec = getRecurrence(recurrenceId);
  if (!rec || rec.org_id !== session.org_id) return { ok: false, error: "That recurring task is gone." };
  const projectId = rec.project_id;
  if (!(await requireScheduleEdit(session, projectId))) {
    return { ok: false, error: "You can view this project but not change its schedule." };
  }
  const summary = getTask(rec.summary_task_id);
  if (!summary) return { ok: false, error: "The recurring task's summary is gone." };
  if (rec.version !== version) return { ok: false, error: CONFLICT_MESSAGE, conflict: true };
  const problem = recurrenceProblem(pattern);
  if (problem) return { ok: false, error: problem };

  const oldTitle = summary.title;
  const title = parsed.data.title?.trim() || oldTitle;
  const before = recurrencePattern(rec);
  const resourceIds = parsed.data.resourceIds
    ? workResources(projectId, parsed.data.resourceIds).map((r) => r.id)
    : rec.resource_ids;
  const generated = generateOccurrences(pattern, projectCalendar(projectId).calendar);
  const existing = existingOccurrences(rec);
  const plan = planRecurrenceChange({
    existing,
    generated,
    from: tzDateIso(),
    title,
    previousTitle: oldTitle,
  });
  const preview = previewOf(plan, pattern);
  if (
    expected &&
    (expected.adds !== preview.counts.adds ||
      expected.removes !== preview.counts.removes ||
      expected.keeps !== preview.counts.keeps)
  ) {
    return {
      ok: false,
      error: `The series changed while you were editing: now it ${preview.summary.charAt(0).toLowerCase()}${preview.summary.slice(1)}. Check and save again.`,
      preview,
    };
  }
  const actor = { id: session.sub, name: session.full_name };
  const project = getProject(projectId);
  const autoWbs = autoWbsNumberingEnabled(project);
  const reason = `Recurring task changed: ${patternText(pattern)}`.slice(0, 500);

  if (title !== oldTitle) updateTask(summary.id, { title }, undefined, { actor });

  const removedIds: string[] = [];
  const warnings: string[] = [];
  for (const r of plan.remove) {
    const res = deleteTask(r.id);
    if (res.ok) removedIds.push(r.id);
    else warnings.push(`${r.title}: ${res.error}`);
  }
  const oldDefaults = rec.resource_ids;
  const resourcesChanged = !sameIds(oldDefaults, resourceIds);
  for (const u of plan.update) {
    const t = getTask(u.id);
    if (!t) continue;
    if (u.finish && u.finish !== (t.end_date ?? "").slice(0, 10)) {
      changeTaskDates({ taskId: t.id, start_date: t.start_date, end_date: u.finish, reason, source: "drawer", actor });
    }
    const patch: Partial<Task> = {};
    if (u.title) patch.title = u.title;
    if (u.index != null) patch.occurrence_index = u.index;
    if (Object.keys(patch).length) updateTask(t.id, patch, undefined, { actor });
  }
  if (resourcesChanged) {
    // Untouched occurrences that still carry the old defaults take the new ones.
    const kept = plan.keep.filter((k) => k.reason === "unchanged").map((k) => k.id);
    const next = workResources(projectId, resourceIds);
    for (const id of kept) {
      const current = listAssignments(projectId, id).map((a) => a.resource_id);
      if (!sameIds(current, oldDefaults)) continue;
      setTaskAssignments(
        projectId,
        id,
        next.map((r) => ({ resource_id: r.id, units: 1, work_hours: null }))
      );
      updateTask(
        id,
        { assignee_id: next[0]?.user_id ?? null, assignee_name: next[0]?.name ?? null },
        undefined,
        { actor }
      );
    }
  }
  // Part-day times (1.25): new occurrences copy the times the series already uses.
  const timed = seriesTasks(rec.id, projectId).find((t) => t.start_time || t.end_time);
  const times = timed ? { start_time: timed.start_time ?? null, end_time: timed.end_time ?? null } : null;
  for (const a of plan.add) {
    makeOccurrence({ session, rec, title: a.title, index: a.index, start: a.start, finish: a.finish, resourceIds, autoWbs, times });
  }
  updateRecurrence(rec.id, { pattern, resource_ids: resourceIds, actor });
  fitSummary(session, summary.id, projectId, rec.id, reason);
  if (summary.description === patternText(before)) {
    updateTask(summary.id, { description: patternText(pattern) }, undefined, { actor });
  }

  const beforeRow = rowFromPattern(before);
  const afterRow = rowFromPattern(pattern);
  const changed = (Object.keys(afterRow) as (keyof typeof afterRow)[]).filter(
    (k) => beforeRow[k] !== afterRow[k]
  );
  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "task_recurrence",
    entity_id: rec.id,
    entity_label: title,
    project_id: projectId,
    before_data: {
      title: oldTitle,
      pattern: patternText(before),
      ...beforeRow,
      resource_ids: oldDefaults,
    },
    after_data: {
      title,
      pattern: patternText(pattern),
      ...afterRow,
      resource_ids: resourceIds,
      summary: preview.summary,
      ...auditPlan(plan),
      ...(warnings.length ? { warnings } : {}),
    },
    changed_fields: [
      ...changed,
      ...(resourcesChanged ? ["resource_ids"] : []),
      ...(title !== oldTitle ? ["title"] : []),
    ],
  });
  await flushPersistence(null);
  revalidateProject(projectId);
  return {
    ok: true,
    recurrenceId: rec.id,
    summary: preview.summary,
    tasks: [getTask(summary.id)!, ...seriesTasks(rec.id, projectId)],
    removedIds,
  };
}

// ------------------------------------------------------------- meeting notes

/**
 * An occurrence of a meeting ("Site meeting 4", "Safety walk 2") opens its
 * meeting note in the 1.14 notes pane, starting one when it has none: the
 * note is dated on the occurrence and its first line links back to it.
 */
export async function occurrenceNoteAction(
  taskId: string
): Promise<{ ok: true; noteId: string; created: boolean } | { ok: false; error: string }> {
  const session = await requireSession();
  await freshSeries();
  const task = getTask(taskId);
  if (!task || task.org_id !== session.org_id) return { ok: false, error: "Task not found." };
  const projectId = task.project_id;
  await requirePermission(session, "meetings.view", { projectId });
  const link = noteLinkForTask(task.id);
  const existing = link ? getMeetingNote(link.note_id) : null;
  if (existing) return { ok: true, noteId: existing.id, created: false };
  if (!looksLikeMeeting(task.title) && task.recurrence_id == null) {
    return { ok: false, error: "Only meetings and walks have meeting notes." };
  }
  if (!hasPermission(session, "meetings.create", { projectId }) || !canWriteProject(session, projectId)) {
    return { ok: false, error: "There are no notes for this meeting yet, and you cannot start them." };
  }
  const label = task.title.replace(/[[\]\n]/g, " ").slice(0, 80);
  const firstLine = `Notes for ${taskMarker(projectId, task.id, label)}`;
  const onTeam = listProjectMembers(projectId).some((m) => m.user_id === session.sub);
  const note = createMeetingNote({
    org_id: session.org_id,
    project_id: projectId,
    title: task.title,
    meeting_date: task.start_date?.slice(0, 10) ?? tzDateIso(),
    attendee_ids: onTeam ? [session.sub] : [],
    body: `${firstLine}\n\n## Actions\n\n`,
    actor: { id: session.sub, name: session.full_name },
  });
  addNoteTaskLink({
    note,
    task_id: task.id,
    line_text: firstLine,
    actor: { id: session.sub, name: session.full_name },
  });
  await logAudit({
    session,
    org_id: session.org_id,
    action: "create",
    entity_type: "meeting_note",
    entity_id: note.id,
    entity_label: note.title,
    project_id: projectId,
    after_data: { title: note.title, meeting_date: note.meeting_date, task_id: task.id },
  });
  await flushPersistence(null);
  return { ok: true, noteId: note.id, created: true };
}
