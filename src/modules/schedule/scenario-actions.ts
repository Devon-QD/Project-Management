"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { getAssignment, getResource, updateAssignment } from "@/modules/schedule/import/store";
import {
  discardScenario,
  ensureDraftScenario,
  getDraftScenario,
  overlayForScenario,
  scenarioView,
  setScenarioDate,
  type ScenarioOverlay,
} from "@/modules/schedule/scenario-store";
import { segmentsByTask, setTaskSegments } from "@/modules/schedule/segments-store";
import { autoSchedule } from "@/lib/schedule/auto-schedule";
import { momentOf } from "@/lib/schedule/part-day";
import { taskEditScopeNeeded } from "@/lib/permissions/scope";
import {
  autoInputFor,
  hasPredecessors,
  holdHandSetStart,
  rescheduleProject,
  summaryIds,
} from "@/modules/schedule/auto-reschedule";
import {
  isSwitchScenario,
  CLEAR_LEVEL_SCENARIO_NAME,
  LEVEL_SCENARIO_NAME,
  SWITCH_AUTO_KEEP_SCENARIO_NAME,
} from "@/modules/schedule/scenario-names";
import {
  auditDateChange,
  changeTaskDatesWithSegments,
} from "@/modules/tasks/date-change-server";
import { getTask, listTasks, updateTask, type Task } from "@/modules/tasks/store";

const SOT = new Set([
  "schedule_scenarios",
  "schedule_scenario_dates",
  "schedule_scenario_overtime",
  "schedule_assignments",
  "schedule_resources",
  "task_segments",
]);

async function hydrate() {
  await reloadSqlCollections(SOT);
}

const scopeSchema = z.object({
  projectId: z.string().optional(),
  masterId: z.string().optional(),
});

export async function getWhatIfAction(input: {
  projectId?: string;
  masterId?: string;
}) {
  const session = await requireSession();
  await requirePermission(session, "schedule.view", { projectId: input.projectId });
  await hydrate();
  const parsed = scopeSchema.safeParse(input);
  if (!parsed.success) return { scenario: null, overlay: [] };
  const draft = getDraftScenario({
    org_id: session.org_id,
    project_id: parsed.data.projectId ?? null,
    master_id: parsed.data.masterId ?? null,
  });
  if (!draft) return { scenario: null, overlay: [] };
  return scenarioView(draft.id);
}

export async function ensureWhatIfAction(input: {
  projectId?: string;
  masterId?: string;
}) {
  const session = await requireSession();
  await requirePermission(session, "schedule.manage", { projectId: input.projectId });
  await hydrate();
  const parsed = scopeSchema.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid" };
  if (!parsed.data.projectId && !parsed.data.masterId) {
    return { ok: false as const, error: "invalid" };
  }
  const scenario = ensureDraftScenario({
    org_id: session.org_id,
    project_id: parsed.data.projectId ?? null,
    master_id: parsed.data.masterId ?? null,
    created_by: session.sub,
  });
  revalidateWhatIf(parsed.data);
  await flushPersistence(null);
  return { ok: true as const, scenario, overlay: overlayForScenario(scenario.id) };
}

export async function setWhatIfDateAction(input: {
  scenarioId: string;
  taskId: string;
  start_date: string;
  end_date: string | null;
}) {
  const session = await requireSession();
  await hydrate();
  const task = getTask(input.taskId);
  await requirePermission(session, "schedule.manage", { projectId: task?.project_id });
  if (!task) return { ok: false as const, error: "not_found" };
  if (task.date_locked) return { ok: false as const, error: "date_locked" };
  const rows = setScenarioDate({
    scenario_id: input.scenarioId,
    task_id: input.taskId,
    start_date: input.start_date,
    end_date: input.end_date,
  });
  if (!rows) return { ok: false as const, error: "not_found" };
  // Moved by hand: a levelling split no longer fits; its stored pieces move with it.
  setTaskSegments(task, [], input.scenarioId);
  revalidatePath(`/projects/${task.project_id}/schedule`);
  await flushPersistence(null);
  return {
    ok: true as const,
    overlay: overlayForScenario(input.scenarioId),
  };
}

export async function discardWhatIfAction(scenarioId: string) {
  const session = await requireSession();
  await hydrate();
  const view = scenarioView(scenarioId);
  await requirePermission(session, "schedule.manage", { projectId: view?.scenario.project_id });
  const ok = discardScenario(scenarioId);
  if (view?.scenario.project_id) {
    revalidatePath(`/projects/${view.scenario.project_id}/schedule`);
  }
  if (view?.scenario.master_id) {
    revalidatePath(`/masters/${view.scenario.master_id}`);
  }
  await flushPersistence(null);
  return { ok };
}

const taskReasonsSchema = z
  .record(z.string().min(1), z.string().trim().max(500))
  .optional();

/** The shared reason, then this task's own ("Resource levelling: Delayed 3 …"). */
function promoteReason(reason: string, own: string | undefined) {
  const text = own?.trim() ? `${reason}: ${own.trim()}` : reason;
  return text.length > 500 ? `${text.slice(0, 499)}…` : text;
}

const fmtH = (n: number) => String(Math.round(n * 100) / 100);

/**
 * Set the overtime a draft planned on one task's assignments (Recover the
 * finish), with one audit row for the task. Hours that were empty are saved
 * with it, since the duration they followed has changed.
 */
async function applyDraftOvertime(
  session: Awaited<ReturnType<typeof requireSession>>,
  task: Task,
  overtime: NonNullable<ScenarioOverlay["overtime"]>,
  reason: string
) {
  const before: Record<string, unknown>[] = [];
  const after: Record<string, unknown>[] = [];
  for (const o of overtime) {
    const a = getAssignment(o.assignment_id);
    if (!a || a.task_id !== task.id) continue;
    const name = getResource(a.resource_id)?.name ?? "Resource";
    before.push({ resource_name: name, overtime_hours: a.overtime_hours ?? null, work_hours: a.work_hours ?? null });
    updateAssignment(a.id, {
      overtime_hours: o.after > 0 ? o.after : null,
      ...(a.work_hours == null && o.work_hours != null ? { work_hours: o.work_hours } : {}),
    });
    after.push({ resource_name: name, overtime_hours: a.overtime_hours ?? null, work_hours: a.work_hours ?? null });
  }
  if (!after.length) return;
  await logAudit({
    session,
    org_id: session.org_id,
    action: "overtime_changed",
    entity_type: "task",
    entity_id: task.id,
    entity_label: task.title,
    project_id: task.project_id,
    before_data: { assignments: before },
    after_data: {
      assignments: after,
      reason,
      overtime: overtime.map((o) => `${fmtH(o.before)} h → ${fmtH(o.after)} h`).join(", "),
    },
    changed_fields: ["overtime_hours"],
  });
}

type Session = Awaited<ReturnType<typeof requireSession>>;

async function requireTaskEdit(session: Session, task: Task) {
  await requirePermission(session, "tasks.edit", {
    scopeNeeded: taskEditScopeNeeded(session, task),
    projectId: task.project_id,
    entityType: "task",
    entityId: task.id,
  });
}

/**
 * Save one draft row's dates through the audited date change. An automatic
 * task whose start the draft moved holds it as "Start no earlier than"
 * (`holdStart`), except for levelling, whose delay is set afterwards.
 * Rescheduling runs once, after every row.
 */
async function saveDraftDates(
  session: Session,
  task: Task,
  row: ScenarioOverlay,
  reason: string,
  holdStart: boolean
): Promise<{ ok: true } | { ok: false; message: string }> {
  await requireTaskEdit(session, task);
  const res = changeTaskDatesWithSegments({
    task,
    start_date: row.start,
    end_date: row.finish,
    reason,
    source: "what-if",
    actor: { id: session.sub, name: session.full_name },
    expectedVersion: task.version,
    ...(row.draftSegments ? { segments: row.segments ?? [] } : {}),
    // Levelled by the hour (1.42): the draft's times replace the task's.
    ...(row.timesSet ? { start_time: row.startTime ?? null, end_time: row.finishTime ?? null } : {}),
  });
  if (!res.ok) {
    if (res.error === "unchanged") {
      // Same span: a levelling split may still change the pauses.
      if (row.draftSegments) setTaskSegments(task, row.segments ?? []);
      return { ok: true };
    }
    return {
      ok: false,
      message: res.error === "date_locked" ? `${task.title}: dates are locked` : `${task.title}: ${res.error}`,
    };
  }
  await auditDateChange(session, res);
  if (holdStart) await holdHandSetStart(session, res.before, res.task, "what-if");
  return { ok: true };
}

/**
 * Levelling Apply on automatic tasks: a levelling delay holds each at its
 * levelled start (Project's Leveling Delay), so it does not snap back to its
 * links. Audited per task.
 */
async function setLevellingDelays(session: Session, projectId: string, starts: Record<string, string>) {
  const tasks = listTasks(projectId);
  const result = autoSchedule(autoInputFor(projectId, tasks, { holds: { starts, as: "delay" } }));
  for (const [taskId, hold] of Object.entries(result.holds)) {
    const task = getTask(taskId);
    const next = hold.leveling_delay ?? 0;
    if (!task || (task.leveling_delay ?? 0) === next) continue;
    const before = task.leveling_delay ?? null;
    const res = updateTask(task.id, { leveling_delay: next > 0 ? next : null });
    if (!res.ok) continue;
    await logAudit({
      session,
      org_id: session.org_id,
      action: "update",
      entity_type: "task",
      entity_id: task.id,
      entity_label: task.title,
      project_id: task.project_id,
      before_data: { leveling_delay: before },
      after_data: { leveling_delay: next > 0 ? next : null, reason: "Resource levelling" },
      changed_fields: ["leveling_delay"],
    });
  }
}

/**
 * Clear levelling Apply (1.41): every levelling delay on the project goes
 * (audited per task), so automatic tasks follow their links again.
 */
async function clearLevellingDelays(session: Session, projectId: string) {
  for (const task of listTasks(projectId)) {
    const before = task.leveling_delay ?? null;
    if (!before) continue;
    const res = updateTask(task.id, { leveling_delay: null });
    if (!res.ok) continue;
    await logAudit({
      session,
      org_id: session.org_id,
      action: "update",
      entity_type: "task",
      entity_id: task.id,
      entity_label: task.title,
      project_id: task.project_id,
      before_data: { leveling_delay: before },
      after_data: { leveling_delay: null, reason: CLEAR_LEVEL_SCENARIO_NAME },
      changed_fields: ["leveling_delay"],
    });
  }
}

/**
 * Clear levelling Apply: each task in the preview takes its previewed dates
 * (audited date change; tasks levelling moved go back to their dates
 * before), pauses levelling added are taken out, every levelling delay is
 * cleared, and one reschedule settles the automatic tasks.
 */
async function applyClearLevelling(
  session: Session,
  view: NonNullable<ReturnType<typeof scenarioView>>,
  reason: string,
  reasons: Record<string, string>
) {
  const projectId = view.scenario.project_id;
  if (!projectId) return { ok: false as const, error: "invalid", promoted: 0 };
  await requirePermission(session, "schedule.manage", { projectId });
  const pieces = segmentsByTask([projectId]);
  let promoted = 0;
  const errors: string[] = [];
  for (const row of view.overlay.filter((o) => o.wouldMove)) {
    const task = getTask(row.task_id);
    if (!task || task.project_id !== projectId) continue;
    const pauses = (pieces.get(task.id) ?? []).slice(1);
    const unpause = pauses.length > 0 && pauses.every((g) => g.source === "leveling");
    // Automatic tasks too: the preview is where they sit with no delays,
    // and one with no links keeps its stored start as its anchor.
    const res = await saveDraftDates(
      session,
      task,
      unpause ? { ...row, draftSegments: true, segments: [] } : row,
      promoteReason(reason, reasons[row.task_id]),
      false
    );
    if (!res.ok) {
      errors.push(res.message);
      continue;
    }
    promoted += 1;
  }
  await clearLevellingDelays(session, projectId);
  const outcome = await rescheduleProject(projectId, `the what-if “${view.scenario.name}” was applied`, {
    session,
    reasons,
  });
  errors.push(...outcome.errors);
  discardScenario(view.scenario.id);
  revalidatePath(`/projects/${projectId}/schedule`);
  await flushPersistence(null);
  return { ok: true as const, promoted, errors };
}

/**
 * Switch to automatic Apply: the draft's tasks become automatic (audited
 * each), tasks with nothing before them keep their start as "Start no
 * earlier than" when the preview said so, and one reschedule moves them to
 * the dates the preview showed.
 */
async function applySwitchToAutomatic(
  session: Session,
  view: NonNullable<ReturnType<typeof scenarioView>>,
  reason: string
) {
  const projectId = view.scenario.project_id;
  if (!projectId) return { ok: false as const, error: "invalid", promoted: 0 };
  await requirePermission(session, "schedule.manage", { projectId });
  const keepStarts = view.scenario.name === SWITCH_AUTO_KEEP_SCENARIO_NAME;
  const tasks = listTasks(projectId);
  const summaries = summaryIds(tasks);
  let promoted = 0;
  const errors: string[] = [];
  for (const row of view.overlay) {
    const task = getTask(row.task_id);
    if (!task || task.schedule_mode === "auto") continue;
    if (task.recurrence_id && task.occurrence_index != null) continue;
    const patch: Partial<Task> = { schedule_mode: "auto" };
    if (
      keepStarts &&
      !summaries.has(task.id) &&
      task.start_date &&
      !hasPredecessors(task, tasks) &&
      (task.constraint_type ?? "ASAP").toUpperCase() === "ASAP"
    ) {
      patch.constraint_type = "SNET";
      patch.constraint_date = task.start_date.slice(0, 10);
    }
    const before = {
      schedule_mode: task.schedule_mode ?? null,
      constraint_type: task.constraint_type ?? null,
      constraint_date: task.constraint_date ?? null,
    };
    const res = updateTask(task.id, patch);
    if (!res.ok) {
      errors.push(`${task.title}: ${res.error}`);
      continue;
    }
    await logAudit({
      session,
      org_id: session.org_id,
      action: "update",
      entity_type: "task",
      entity_id: task.id,
      entity_label: task.title,
      project_id: task.project_id,
      before_data: before,
      after_data: { ...patch, reason },
      changed_fields: Object.keys(patch),
    });
    promoted += 1;
  }
  const outcome = await rescheduleProject(projectId, `${plural(promoted, "task")} switched to automatic`, { session });
  discardScenario(view.scenario.id);
  revalidatePath(`/projects/${projectId}/schedule`);
  await flushPersistence(null);
  return {
    ok: true as const,
    promoted,
    moved: outcome.moved.length,
    errors: [...errors, ...outcome.errors],
  };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export async function promoteWhatIfAction(input: {
  scenarioId: string;
  reason: string;
  /** Per-task detail added to the reason (levelling explains each move). */
  reasons?: Record<string, string>;
}) {
  const session = await requireSession();
  await requirePermission(session, "schedule.manage");
  await hydrate();
  await reloadSqlCollections(
    new Set(["tasks", "task_dependencies", "task_date_changes", "task_segments", "project_members"]),
    { force: true }
  );
  const reason = input.reason.trim();
  if (!reason) return { ok: false as const, error: "reason_required", promoted: 0 };
  const parsedReasons = taskReasonsSchema.safeParse(input.reasons);
  const reasons = parsedReasons.success ? (parsedReasons.data ?? {}) : {};
  const view = scenarioView(input.scenarioId);
  if (!view) return { ok: false as const, error: "not_found", promoted: 0 };
  if (isSwitchScenario(view.scenario.name)) {
    return applySwitchToAutomatic(session, view, reason);
  }
  if (view.scenario.name === CLEAR_LEVEL_SCENARIO_NAME) {
    return applyClearLevelling(session, view, reason, reasons);
  }
  const levelling = view.scenario.name === LEVEL_SCENARIO_NAME;
  let promoted = 0;
  const errors: string[] = [];
  const projects = new Set<string>();
  const levelled = new Map<string, Record<string, string>>();
  for (const row of view.overlay.filter((o) => o.wouldMove)) {
    const task = getTask(row.task_id);
    if (!task) continue;
    projects.add(task.project_id);
    const text = promoteReason(reason, reasons[row.task_id]);
    if (row.overtime?.length) {
      // Recover the finish: the shorter dates and the overtime go together.
      await requirePermission(session, "schedule.edit", {
        projectId: task.project_id,
        entityType: "task",
        entityId: task.id,
      });
      const moves = row.start !== row.storedStart || row.finish !== row.storedFinish;
      if (moves) {
        const res = await saveDraftDates(session, task, row, text, true);
        if (!res.ok) {
          errors.push(res.message);
          continue;
        }
      }
      await applyDraftOvertime(session, getTask(row.task_id) ?? task, row.overtime, text);
      promoted += 1;
      continue;
    }
    if (row.draftSegments) {
      // Levelling split this task: its dates and pieces change together.
      await requirePermission(session, "schedule.edit", {
        projectId: task.project_id,
        entityType: "task",
        entityId: task.id,
      });
    }
    const res = await saveDraftDates(session, task, row, text, !levelling);
    if (!res.ok) {
      errors.push(res.message);
      continue;
    }
    promoted += 1;
    if (levelling && task.schedule_mode === "auto") {
      const starts = levelled.get(task.project_id) ?? {};
      // With the time it starts at (1.42), so a part-day task keeps it.
      starts[task.id] = momentOf(row.start, row.timesSet ? row.startTime : task.start_time);
      levelled.set(task.project_id, starts);
    }
  }
  // Automatic tasks: levelling holds them with a delay; then one reschedule
  // per project moves whatever follows (each move audited with its cause).
  for (const [projectId, starts] of levelled) {
    await setLevellingDelays(session, projectId, starts);
  }
  for (const projectId of projects) {
    const outcome = await rescheduleProject(projectId, `the what-if “${view.scenario.name}” was applied`, {
      session,
      reasons: levelling ? reasons : undefined,
    });
    errors.push(...outcome.errors);
  }
  discardScenario(input.scenarioId);
  if (view.scenario.project_id) {
    revalidatePath(`/projects/${view.scenario.project_id}/schedule`);
  }
  if (view.scenario.master_id) {
    revalidatePath(`/masters/${view.scenario.master_id}`);
  }
  await flushPersistence(null);
  return { ok: true as const, promoted, errors };
}

function revalidateWhatIf(input: { projectId?: string; masterId?: string }) {
  if (input.projectId) revalidatePath(`/projects/${input.projectId}/schedule`);
  if (input.masterId) revalidatePath(`/masters/${input.masterId}`);
}
