"use server";

import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import { emitEvent } from "@/lib/events/emit";
import { CONFLICT_MESSAGE } from "@/lib/live/types";
import {
  ensureSqlSotHydrated,
  flushPersistence,
  reloadSqlCollections,
} from "@/lib/persistence/sync";
import { requirePermission } from "@/lib/permissions/check";
import { canWriteProject } from "@/lib/permissions/project-acl";
import { taskEditScopeNeeded } from "@/lib/permissions/scope";
import { requireSession } from "@/modules/auth/actions";
import { getCostCode, listCostCodes } from "@/modules/budget/store";
import { dismissLinkedNotices } from "@/modules/notifications/dismiss";
import { autoWbsNumberingEnabled, getProject } from "@/modules/projects/store";
import { listLocalUsers } from "@/lib/auth/local-users";
import { tzDateIso } from "@/lib/schedule/progress";
import {
  planSuccessorShifts,
  waitingOn,
  waitingOnText,
  wouldCreateCycle,
} from "@/modules/tasks/dependencies";
import {
  ballInCourtSchema,
  changedTaskFields,
  changeTaskDatesSchema,
  createTaskSchema,
  deleteTaskSchema,
  setAssigneeSchema,
  setDependenciesSchema,
  updateTaskSchema,
  type TaskPatch,
} from "@/modules/tasks/schemas";
import {
  CLEAR_OVERDUE_FLAG,
  addComment,
  changeTaskDates,
  createTask,
  deleteTask,
  getTask,
  getTaskIncludingDeleted,
  getComment,
  listComments,
  listDateChanges,
  listStatusUpdates,
  listTaskStatusEvents,
  listTasks,
  restoreTask,
  updateTask,
  type Task,
  type TaskDateChangeSource,
  type TaskDependency,
  type TaskStatus,
} from "@/modules/tasks/store";
import {
  listAssignments,
  listCalendars,
  listResources,
} from "@/modules/schedule/import/store";
import { processMentions } from "@/modules/mentions/service";
import { notifyTaskUpdated } from "@/modules/notifications/engine";
import { threadRootId } from "@/modules/tasks/activity";
import { taskAuditChanges } from "@/modules/tasks/activity-server";

async function reloadTasksFromSql() {
  await reloadSqlCollections(
    new Set([
      "tasks",
      "task_dependencies",
      "task_checklist_items",
      "task_date_changes",
      "task_status_events",
    ]),
    { force: true }
  );
}

export async function listProjectTasksAction(projectId: string) {
  const session = await requireSession();
  await requirePermission(session, "tasks.view", { projectId });
  await ensureSqlSotHydrated();
  await reloadTasksFromSql();
  return listTasks(projectId);
}

export async function getTaskDrawerAction(taskId: string) {
  const session = await requireSession();
  const task = getTask(taskId);
  if (!task) return null;
  await requirePermission(session, "tasks.view", { projectId: task.project_id });
  return {
    task,
    comments: listComments(taskId),
    dateChanges: listDateChanges(taskId),
    statusEvents: listTaskStatusEvents(taskId),
    /** Status pulses, newest first (1.11.0). */
    statusUpdates: listStatusUpdates(taskId),
    /** Audited edits on the task, in words, for the activity timeline. */
    changes: await taskAuditChanges(session.org_id, taskId),
    calendars: listCalendars(task.project_id),
    resources: listResources(task.project_id),
    assignments: listAssignments(task.project_id, task.id),
    /** This org's budget cost codes, for the task's cost code picker. */
    costCodes: listCostCodes()
      .filter((c) => c.org_id === session.org_id)
      .map((c) => ({ id: c.id, code: c.code, name: c.name }))
      .sort((a, b) => a.code.localeCompare(b.code)),
  };
}

export async function updateTaskAction(input: {
  taskId: string;
  version: number;
  status?: TaskStatus;
  progress?: number;
  qty_planned?: number | null;
  qty_measured?: number | null;
  qty_unit?: string | null;
  title?: string;
  description?: string;
  priority?: Task["priority"];
  wbs_code?: string | null;
  milestone?: boolean;
  calendar_id?: string | null;
  constraint_type?: string | null;
  constraint_date?: string | null;
  cost_amount?: number | null;
  /** Budget cost code for the task's schedule cost (this org's codes only). */
  cost_code_id?: string | null;
  actual_start?: string | null;
  actual_finish?: string | null;
  estimate_hours?: number | null;
  roadmap_horizon?: Task["roadmap_horizon"];
  target_quarter?: string | null;
  custom_fields?: Record<string, string>;
  checklist?: { id: string; text: string; done: boolean }[];
  /** PM override when predecessors are not yet satisfied (requires tasks.manage). */
  override_reason?: string;
}) {
  const session = await requireSession();

  const parsed = updateTaskSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false as const,
      error: "invalid",
      message: parsed.error.issues[0]?.message ?? "Invalid task update",
    };
  }
  const { taskId, version, ...rest } = parsed.data;

  await reloadTasksFromSql();
  const before = getTask(taskId);
  if (!before) return { ok: false as const, error: "not_found" };
  await requireTaskEdit(session, before);
  if (rest.cost_code_id && getCostCode(rest.cost_code_id)?.org_id !== session.org_id) {
    return {
      ok: false as const,
      error: "invalid",
      message: "That cost code does not exist.",
    };
  }

  const patch: TaskPatch = rest;
  const changed: string[] = changedTaskFields(before, patch);
  if (changed.length === 0 && before.version === version) {
    return { ok: true as const, task: before, unchanged: true as const };
  }

  const target =
    rest.status === "done" && before.status !== "done"
      ? ("done" as const)
      : rest.status === "in_progress" && before.status !== "in_progress"
        ? ("in_progress" as const)
        : null;
  let override: { reason: string; waits: ReturnType<typeof waitingOn> } | null =
    null;
  if (target) {
    const byId = new Map(listTasks(before.project_id).map((t) => [t.id, t]));
    const waits = waitingOn(before, byId, tzDateIso(), target);
    if (waits.length) {
      const reason = (input.override_reason ?? "").trim().slice(0, 500);
      const waiting = waits.map((w) => ({
        id: w.task.id,
        title: w.task.title,
        type: w.type,
        condition: w.condition,
      }));
      const message = `Waiting on: ${waitingOnText(waits)}`;
      if (!reason) {
        return {
          ok: false as const,
          error: "waiting",
          message,
          waiting,
          task: before,
        };
      }
      try {
        await requirePermission(session, "tasks.manage", {
          projectId: before.project_id,
          entityType: "task",
        });
      } catch {
        return {
          ok: false as const,
          error: "override_denied",
          message: `${message}. Only a project manager can override.`,
          waiting,
          task: before,
        };
      }
      override = { reason, waits };
    }
  }

  const completes =
    rest.status === "done" ||
    rest.status === "cancelled" ||
    rest.status === "na" ||
    (rest.progress ?? 0) >= 100;
  const fullPatch: Partial<Task> =
    completes && before.overdue_flag_reason
      ? { ...patch, ...CLEAR_OVERDUE_FLAG }
      : patch;
  if (fullPatch !== patch) changed.push("overdue_flag_reason");

  const result = updateTask(taskId, fullPatch, version, {
    actor: { id: session.sub, name: session.full_name },
  });

  if (!result.ok) {
    if (result.error === "conflict") {
      return {
        ok: false as const,
        error: "conflict",
        message: CONFLICT_MESSAGE,
        task: result.task,
      };
    }
    return { ok: false as const, error: result.error };
  }

  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "task",
    entity_id: result.task.id,
    entity_label: result.task.title,
    project_id: result.task.project_id,
    before_data: before,
    after_data: result.task,
    changed_fields: changed,
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "task.updated",
    entity_type: "task",
    entity_id: result.task.id,
    project_id: result.task.project_id,
    payload: { status: result.task.status, progress: result.task.progress },
  });
  await notifyTaskUpdated({
    org_id: session.org_id,
    project_id: result.task.project_id,
    task: result.task,
    actor: session,
  });
  if (override) {
    await logAudit({
      session,
      org_id: session.org_id,
      action: "dependency_override",
      entity_type: "task",
      entity_id: result.task.id,
      entity_label: result.task.title,
      project_id: result.task.project_id,
      before_data: { status: before.status },
      after_data: {
        status: result.task.status,
        reason: override.reason,
        waiting_on: override.waits.map((w) => ({
          task_id: w.task.id,
          title: w.task.title,
          type: w.type,
          lag_days: w.lag,
          condition: w.condition,
        })),
      },
      changed_fields: ["status"],
    });
  }
  if (changed.includes("description")) {
    await processMentions({
      session,
      source_type: "task",
      source_id: result.task.id,
      source_label: result.task.title,
      text: result.task.description,
      project_id: result.task.project_id,
    });
  }

  await flushPersistence(null);
  return { ok: true as const, task: result.task };
}

const DATE_ERROR_MESSAGE: Record<string, string> = {
  not_found: "Task not found.",
  conflict: CONFLICT_MESSAGE,
  date_locked: "This task's dates are locked.",
  reason_required: "Give a short reason for changing the dates.",
  invalid_range: "Due date must be on or after start date.",
  unchanged: "Dates are unchanged.",
};

/** Start/due date edit from drawer, table, board or Gantt (one audited path). */
export async function changeTaskDatesAction(input: {
  taskId: string;
  version: number;
  start_date: string | null;
  end_date: string | null;
  reason?: string;
  source?: TaskDateChangeSource;
}) {
  const session = await requireSession();
  const parsed = changeTaskDatesSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false as const,
      error: "invalid",
      message: parsed.error.issues[0]?.message ?? "Invalid dates",
    };
  }
  const d = parsed.data;
  await reloadTasksFromSql();
  const beforeDates = getTask(d.taskId);
  if (!beforeDates) {
    return {
      ok: false as const,
      error: "not_found",
      message: DATE_ERROR_MESSAGE.not_found,
    };
  }
  await requireTaskEdit(session, beforeDates);
  const res = changeTaskDates({
    taskId: d.taskId,
    start_date: d.start_date,
    end_date: d.end_date,
    reason: d.reason,
    source: d.source,
    actor: { id: session.sub, name: session.full_name },
    expectedVersion: d.version,
  });
  if (!res.ok) {
    return {
      ok: false as const,
      error: res.error,
      message: DATE_ERROR_MESSAGE[res.error] ?? res.error,
      task: res.task,
    };
  }
  await auditDateChange(session, res);
  await flushPersistence(null);
  return {
    ok: true as const,
    task: res.task,
    change: res.change,
    successorShifts: shiftPreview(res.task),
  };
}

type Session = Awaited<ReturnType<typeof requireSession>>;

async function hydrateProjectAcl() {
  await reloadSqlCollections(new Set(["project_members"]), { force: true });
}

async function requireTaskEdit(
  session: Session,
  task: Pick<Task, "id" | "project_id" | "assignee_id" | "ball_in_court_id">
) {
  await hydrateProjectAcl();
  await requirePermission(session, "tasks.edit", {
    scopeNeeded: taskEditScopeNeeded(session, task),
    projectId: task.project_id,
    entityType: "task",
    entityId: task.id,
  });
}

async function auditDateChange(
  session: Session,
  res: Extract<ReturnType<typeof changeTaskDates>, { ok: true }>
) {
  const { task, before, change } = res;
  await logAudit({
    session,
    org_id: session.org_id,
    action: "dates_changed",
    entity_type: "task",
    entity_id: task.id,
    entity_label: task.title,
    project_id: task.project_id,
    before_data: {
      start_date: before.start_date,
      end_date: before.end_date,
      baseline_start: before.baseline_start ?? null,
      baseline_due: before.baseline_due ?? null,
    },
    after_data: {
      start_date: task.start_date,
      end_date: task.end_date,
      baseline_start: task.baseline_start ?? null,
      baseline_due: task.baseline_due ?? null,
      reason: change.reason,
      source: change.source,
    },
    changed_fields: ["start_date", "end_date"].filter(
      (k) => before[k as "start_date"] !== task[k as "start_date"]
    ),
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "task.dates_changed",
    entity_type: "task",
    entity_id: task.id,
    project_id: task.project_id,
    payload: {
      old_start: change.old_start,
      old_due: change.old_due,
      new_start: change.new_start,
      new_due: change.new_due,
      reason: change.reason,
    },
  });
}

export type SuccessorShiftPreview = {
  id: string;
  title: string;
  from: { start: string | null; end: string | null };
  to: { start: string; end: string };
  via: string;
  locked: boolean;
};

function shiftPreview(task: Task): SuccessorShiftPreview[] {
  return planSuccessorShifts(listTasks(task.project_id), task.id).map((sh) => ({
    id: sh.task.id,
    title: sh.task.title,
    from: sh.from,
    to: sh.to,
    via: sh.via.title,
    locked: sh.locked,
  }));
}

export async function previewSuccessorShiftsAction(taskId: string) {
  const session = await requireSession();
  const task = getTask(taskId);
  if (!task) return [];
  await requirePermission(session, "tasks.view", { projectId: task.project_id });
  return shiftPreview(task);
}

/**
 * Apply the successor shifts planned after `taskId` slipped. Each move goes
 * through the normal date-change path (history + audit); locked tasks stay put.
 */
export async function shiftSuccessorsAction(input: {
  taskId: string;
  reason: string;
}) {
  const session = await requireSession();
  const reason = String(input.reason ?? "")
    .trim()
    .slice(0, 400);
  if (!reason) {
    return {
      ok: false as const,
      error: "reason_required",
      message: "Give a reason for shifting successors.",
    };
  }
  await reloadTasksFromSql();
  const task = getTask(input.taskId);
  if (!task)
    return {
      ok: false as const,
      error: "not_found",
      message: "Task not found.",
    };
  await requirePermission(session, "tasks.edit", {
    scopeNeeded: "project",
    projectId: task.project_id,
    entityType: "task",
    entityId: task.id,
  });
  const plan = planSuccessorShifts(listTasks(task.project_id), task.id);
  const moved: Task[] = [];
  const skipped: { id: string; title: string; why: string }[] = [];
  for (const sh of plan) {
    if (sh.locked) {
      skipped.push({
        id: sh.task.id,
        title: sh.task.title,
        why: "dates locked",
      });
      continue;
    }
    const res = changeTaskDates({
      taskId: sh.task.id,
      start_date: sh.to.start,
      end_date: sh.to.end,
      reason: `${reason} (shifted after “${sh.via.title}” moved)`,
      source: "dependency",
      actor: { id: session.sub, name: session.full_name },
      expectedVersion: sh.task.version,
    });
    if (!res.ok) {
      skipped.push({
        id: sh.task.id,
        title: sh.task.title,
        why: DATE_ERROR_MESSAGE[res.error] ?? res.error,
      });
      continue;
    }
    await auditDateChange(session, res);
    moved.push(res.task);
  }
  await flushPersistence(null);
  return { ok: true as const, moved, skipped };
}

/**
 * Replace a task's predecessor links (types FS/SS/FF/SF + lag), refusing cycles.
 * The drawer's Successors list edits a link from the other end: it saves the
 * successor's list here and passes `shiftsFrom` (the predecessor) to get that
 * task's successor-shift preview from the same write.
 */
export async function setTaskDependenciesAction(input: {
  taskId: string;
  version: number;
  dependencies: {
    depends_on_task_id: string;
    type: string;
    lag_days: number;
  }[];
  /** Also preview the successor shifts after this task (a predecessor). */
  shiftsFrom?: string;
}) {
  const session = await requireSession();
  const parsed = setDependenciesSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false as const,
      error: "invalid",
      message: parsed.error.issues[0]?.message ?? "Invalid dependencies",
    };
  }
  const { taskId, version, dependencies } = parsed.data;
  await reloadTasksFromSql();
  const before = getTask(taskId);
  if (!before)
    return {
      ok: false as const,
      error: "not_found",
      message: "Task not found.",
    };
  await requireTaskEdit(session, before);
  const projectTasks = listTasks(before.project_id);
  const byId = new Map(projectTasks.map((t) => [t.id, t]));
  const seen = new Set<string>();
  const links: TaskDependency[] = [];
  for (const d of dependencies) {
    const pred = byId.get(d.depends_on_task_id);
    if (!pred) {
      return {
        ok: false as const,
        error: "invalid",
        message: "Predecessor must be a task in this project.",
      };
    }
    if (seen.has(pred.id)) continue;
    seen.add(pred.id);
    links.push({
      depends_on_task_id: pred.id,
      type: d.type,
      lag_days: d.lag_days,
    });
  }
  const graph = projectTasks.map((t) =>
    t.id === taskId ? { id: t.id, dependencies: [] as TaskDependency[] } : t
  );
  for (const l of links) {
    if (wouldCreateCycle(graph, taskId, l.depends_on_task_id)) {
      const title = byId.get(l.depends_on_task_id)?.title ?? "that task";
      return {
        ok: false as const,
        error: "cycle",
        message:
          l.depends_on_task_id === taskId
            ? "A task cannot depend on itself."
            : `Circular link: “${title}” already depends on this task.`,
      };
    }
    graph.find((g) => g.id === taskId)!.dependencies.push(l);
  }
  const prev = before.dependencies.map((d) => ({ ...d }));
  const result = updateTask(taskId, { dependencies: links }, version);
  if (!result.ok) {
    return {
      ok: false as const,
      error: result.error,
      message: DATE_ERROR_MESSAGE[result.error] ?? result.error,
      task: result.task,
    };
  }
  await logAudit({
    session,
    org_id: session.org_id,
    action: "dependencies_changed",
    entity_type: "task",
    entity_id: result.task.id,
    entity_label: result.task.title,
    project_id: result.task.project_id,
    before_data: { dependencies: prev },
    after_data: { dependencies: links },
    changed_fields: ["dependencies"],
  });
  await flushPersistence(null);
  const from =
    input.shiftsFrom && input.shiftsFrom !== taskId
      ? byId.get(input.shiftsFrom)
      : undefined;
  return {
    ok: true as const,
    task: result.task,
    successorShifts: shiftPreview(result.task),
    ...(from
      ? { shiftsFrom: { taskId: from.id, shifts: shiftPreview(from) } }
      : {}),
  };
}

/** Manually flag a task overdue regardless of its dates (cleared by date change / completion). */
export async function markOverdueAction(input: {
  taskId: string;
  version: number;
  reason: string;
}) {
  const session = await requireSession();
  const reason = String(input.reason ?? "")
    .trim()
    .slice(0, 500);
  if (!reason)
    return {
      ok: false as const,
      error: "reason_required",
      message: "Give a reason for marking overdue.",
    };
  await reloadTasksFromSql();
  const before = getTask(input.taskId);
  if (!before)
    return {
      ok: false as const,
      error: "not_found",
      message: "Task not found.",
    };
  await requireTaskEdit(session, before);
  const result = updateTask(
    input.taskId,
    {
      overdue_flag_reason: reason,
      overdue_flagged_by: session.sub,
      overdue_flagged_by_name: session.full_name,
      overdue_flagged_at: new Date().toISOString(),
    },
    input.version
  );
  if (!result.ok) {
    return {
      ok: false as const,
      error: result.error,
      message: DATE_ERROR_MESSAGE[result.error] ?? result.error,
      task: result.task,
    };
  }
  await logAudit({
    session,
    org_id: session.org_id,
    action: "overdue_flagged",
    entity_type: "task",
    entity_id: result.task.id,
    entity_label: result.task.title,
    project_id: result.task.project_id,
    before_data: { overdue_flag_reason: before.overdue_flag_reason ?? null },
    after_data: { overdue_flag_reason: reason },
    changed_fields: ["overdue_flag_reason"],
  });
  return { ok: true as const, task: result.task };
}

export async function clearOverdueFlagAction(input: {
  taskId: string;
  version: number;
}) {
  const session = await requireSession();
  await reloadTasksFromSql();
  const before = getTask(input.taskId);
  if (!before)
    return {
      ok: false as const,
      error: "not_found",
      message: "Task not found.",
    };
  await requireTaskEdit(session, before);
  if (!before.overdue_flag_reason) return { ok: true as const, task: before };
  const reason = before.overdue_flag_reason;
  const result = updateTask(input.taskId, CLEAR_OVERDUE_FLAG, input.version);
  if (!result.ok) {
    return {
      ok: false as const,
      error: result.error,
      message: DATE_ERROR_MESSAGE[result.error] ?? result.error,
      task: result.task,
    };
  }
  await logAudit({
    session,
    org_id: session.org_id,
    action: "overdue_flag_cleared",
    entity_type: "task",
    entity_id: result.task.id,
    entity_label: result.task.title,
    project_id: result.task.project_id,
    before_data: { overdue_flag_reason: reason },
    after_data: { overdue_flag_reason: null },
    changed_fields: ["overdue_flag_reason"],
  });
  return { ok: true as const, task: result.task };
}

export async function listTaskDateChangesAction(taskId: string) {
  const session = await requireSession();
  const task = getTask(taskId);
  if (!task) return [];
  await requirePermission(session, "tasks.view", { projectId: task.project_id });
  return listDateChanges(taskId);
}

export async function setBallInCourtAction(input: {
  taskId: string;
  version: number;
  userId: string | null;
}) {
  const session = await requireSession();
  const parsed = ballInCourtSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false as const, error: "invalid", message: "Invalid user" };
  const { taskId, version, userId } = parsed.data;
  await reloadTasksFromSql();
  const before = getTask(taskId);
  if (!before)
    return {
      ok: false as const,
      error: "not_found",
      message: "Task not found.",
    };
  await requirePermission(session, "tasks.edit", {
    scopeNeeded: "project",
    projectId: before.project_id,
    entityType: "task",
    entityId: before.id,
  });
  let name: string | null = null;
  if (userId) {
    const user = listLocalUsers().find(
      (u) => u.id === userId && u.org_id === session.org_id
    );
    if (!user)
      return { ok: false as const, error: "invalid", message: "Unknown user" };
    name = user.full_name;
  }
  const snapshot = { ...before };
  const result = updateTask(
    taskId,
    { ball_in_court_id: userId, ball_in_court_name: name },
    version
  );
  if (!result.ok) {
    return {
      ok: false as const,
      error: result.error,
      message: DATE_ERROR_MESSAGE[result.error] ?? result.error,
      task: result.task,
    };
  }
  await logAudit({
    session,
    org_id: session.org_id,
    action: "ball_in_court_changed",
    entity_type: "task",
    entity_id: result.task.id,
    entity_label: result.task.title,
    project_id: result.task.project_id,
    before_data: {
      ball_in_court_id: snapshot.ball_in_court_id ?? null,
      ball_in_court_name: snapshot.ball_in_court_name ?? null,
    },
    after_data: { ball_in_court_id: userId, ball_in_court_name: name },
    changed_fields: ["ball_in_court_id"],
  });
  await flushPersistence(null);
  return { ok: true as const, task: result.task };
}

export async function setAssigneeAction(input: {
  taskId: string;
  version: number;
  userId: string | null;
}) {
  const session = await requireSession();
  const parsed = setAssigneeSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false as const, error: "invalid", message: "Invalid user" };
  const { taskId, version, userId } = parsed.data;
  await reloadTasksFromSql();
  const before = getTask(taskId);
  if (!before)
    return {
      ok: false as const,
      error: "not_found",
      message: "Task not found.",
    };
  await requirePermission(session, "tasks.edit", {
    scopeNeeded: "project",
    projectId: before.project_id,
    entityType: "task",
    entityId: before.id,
  });
  let name: string | null = null;
  if (userId) {
    const user = listLocalUsers().find(
      (u) => u.id === userId && u.org_id === session.org_id
    );
    if (!user)
      return { ok: false as const, error: "invalid", message: "Unknown user" };
    name = user.full_name;
  }
  const snapshot = { ...before };
  const result = updateTask(
    taskId,
    { assignee_id: userId, assignee_name: name },
    version
  );
  if (!result.ok) {
    return {
      ok: false as const,
      error: result.error,
      message: DATE_ERROR_MESSAGE[result.error] ?? result.error,
      task: result.task,
    };
  }
  await logAudit({
    session,
    org_id: session.org_id,
    action: "assignee_changed",
    entity_type: "task",
    entity_id: result.task.id,
    entity_label: result.task.title,
    project_id: result.task.project_id,
    before_data: {
      assignee_id: snapshot.assignee_id ?? null,
      assignee_name: snapshot.assignee_name ?? null,
    },
    after_data: { assignee_id: userId, assignee_name: name },
    changed_fields: ["assignee_id"],
  });
  await flushPersistence(null);
  return { ok: true as const, task: result.task };
}

const DELETE_ERROR_MESSAGE: Record<string, string> = {
  not_found: "Task not found.",
  already_deleted: "Task is already deleted.",
  conflict: CONFLICT_MESSAGE,
  has_children: "Remove or move subtasks before deleting this task.",
  date_locked: "Dates are locked; this task cannot be deleted.",
  time_bar: "Time-bar tasks cannot be deleted.",
  contract: "Contract-generated tasks cannot be deleted from here.",
};

export async function deleteTaskAction(input: {
  taskId: string;
  version?: number;
}) {
  const session = await requireSession();
  const parsed = deleteTaskSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false as const, error: "invalid", message: "Invalid task" };
  const { taskId, version } = parsed.data;
  await reloadTasksFromSql();
  const before = getTask(taskId);
  if (!before) {
    return {
      ok: false as const,
      error: "not_found",
      message: DELETE_ERROR_MESSAGE.not_found,
    };
  }
  await requirePermission(session, "tasks.delete", {
    projectId: before.project_id,
    entityType: "task",
    entityId: before.id,
  });
  const snapshot = { ...before };
  const result = deleteTask(taskId, version);
  if (result.ok) {
    dismissLinkedNotices({
      entityType: "task",
      entityId: taskId,
      projectId: before.project_id,
    });
  }
  if (!result.ok) {
    return {
      ok: false as const,
      error: result.error,
      message: DELETE_ERROR_MESSAGE[result.error] ?? result.error,
      task: result.task,
    };
  }
  await logAudit({
    session,
    org_id: session.org_id,
    action: "delete",
    entity_type: "task",
    entity_id: result.task.id,
    entity_label: result.task.title,
    project_id: result.task.project_id,
    before_data: snapshot,
    after_data: result.task,
    changed_fields: ["deleted_at"],
  });
  return { ok: true as const, task: result.task };
}

export async function restoreTaskAction(input: { taskId: string }) {
  const session = await requireSession();
  const taskId = String(input.taskId ?? "");
  if (!taskId)
    return { ok: false as const, error: "invalid", message: "Invalid task" };
  const before = getTaskIncludingDeleted(taskId);
  if (!before) {
    return {
      ok: false as const,
      error: "not_found",
      message: "Task not found.",
    };
  }
  await requirePermission(session, "tasks.delete", {
    projectId: before.project_id,
    entityType: "task",
    entityId: before.id,
  });
  const snapshot = { ...before };
  const result = restoreTask(taskId);
  if (!result.ok) {
    return {
      ok: false as const,
      error: result.error,
      message: DELETE_ERROR_MESSAGE[result.error] ?? result.error,
      task: result.task,
    };
  }
  await logAudit({
    session,
    org_id: session.org_id,
    action: "restore",
    entity_type: "task",
    entity_id: result.task.id,
    entity_label: result.task.title,
    project_id: result.task.project_id,
    before_data: snapshot,
    after_data: result.task,
    changed_fields: ["deleted_at"],
  });
  return { ok: true as const, task: result.task };
}

export async function createTaskAction(formData: FormData) {
  const session = await requireSession();
  const projectId = String(formData.get("project_id") ?? "");
  await requirePermission(session, "tasks.create", {
    projectId: projectId || null,
    entityType: "task",
  });

  const parsed = createTaskSchema.safeParse({
    project_id: projectId,
    title: String(formData.get("title") ?? ""),
    description: String(formData.get("description") ?? ""),
    priority: String(formData.get("priority") ?? "") || undefined,
    start_date: String(formData.get("start_date") ?? ""),
    end_date: String(formData.get("end_date") ?? ""),
    parent_id: String(formData.get("parent_id") ?? ""),
  });
  if (!parsed.success) {
    return {
      ok: false as const,
      error: parsed.error.issues[0]?.message ?? "Invalid task",
    };
  }
  const data = parsed.data;

  const project = getProject(data.project_id);
  if (!project || project.org_id !== session.org_id) {
    return { ok: false as const, error: "Project not found." };
  }
  if (data.parent_id) {
    const parent = getTask(data.parent_id);
    if (!parent || parent.project_id !== data.project_id) {
      return {
        ok: false as const,
        error: "Parent task must belong to this project.",
      };
    }
  }

  const task = createTask({
    org_id: session.org_id,
    project_id: data.project_id,
    title: data.title,
    description: data.description,
    priority: data.priority,
    parent_id: data.parent_id,
    start_date: data.start_date,
    end_date: data.end_date,
    auto_wbs: autoWbsNumberingEnabled(project),
    actor: { id: session.sub, name: session.full_name },
  });

  await logAudit({
    session,
    org_id: session.org_id,
    action: "create",
    entity_type: "task",
    entity_id: task.id,
    entity_label: task.title,
    project_id: task.project_id,
    after_data: task,
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "task.created",
    entity_type: "task",
    entity_id: task.id,
    project_id: task.project_id,
    payload: { title: task.title, parent_id: task.parent_id },
  });
  await processMentions({
    session,
    source_type: "task",
    source_id: task.id,
    source_label: task.title,
    text: task.description,
    project_id: task.project_id,
  });
  await flushPersistence(null);

  return { ok: true as const, task };
}

export async function addCommentAction(formData: FormData) {
  const session = await requireSession();
  const parsed = z
    .object({
      task_id: z.string().uuid(),
      body: z.string().min(1).max(4000),
      /** Reply to this comment (1.11.0); empty = a new top-level comment. */
      parent_id: z.string().uuid().nullable(),
    })
    .safeParse({
      task_id: String(formData.get("task_id") ?? ""),
      body: String(formData.get("body") ?? ""),
      parent_id: String(formData.get("parent_id") ?? "") || null,
    });
  if (!parsed.success) {
    return { ok: false as const, error: "Invalid comment" };
  }
  await reloadSqlCollections(
    new Set([
      "tasks",
      "task_comments",
      "mentions",
      "notifications",
      "project_members",
      "users",
    ])
  );
  const task = getTask(parsed.data.task_id);
  if (!task) return { ok: false as const, error: "not_found" };
  // Commenting follows the project seat (Member/PM), not scoped tasks.edit.
  // Site Staff own-scope still applies to field edits via requireTaskEdit.
  if (!canWriteProject(session, task.project_id)) {
    return {
      ok: false as const,
      error: "permission",
      message: "Comments are read-only for viewers.",
    };
  }

  // Replies are one level deep: answering a reply joins the same thread.
  let parentId: string | null = null;
  if (parsed.data.parent_id) {
    const parent = getComment(parsed.data.parent_id);
    if (!parent || parent.task_id !== task.id) {
      return {
        ok: false as const,
        error: "invalid",
        message: "The comment you replied to is not on this task.",
      };
    }
    parentId = threadRootId(listComments(task.id), parent.id);
  }

  const comment = addComment({
    task_id: task.id,
    author_id: session.sub,
    author_name: session.full_name,
    body: parsed.data.body,
    parent_id: parentId,
  });

  await logAudit({
    session,
    org_id: session.org_id,
    action: parentId ? "reply" : "create",
    entity_type: "task_comment",
    entity_id: comment.id,
    entity_label: task.title,
    project_id: task.project_id,
    after_data: {
      task_id: task.id,
      parent_id: parentId,
      mentions: comment.mentions,
    },
  });

  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "task.commented",
    entity_type: "task",
    entity_id: task.id,
    project_id: task.project_id,
    payload: { mentions: comment.mentions, parent_id: parentId },
  });
  await processMentions({
    session,
    source_type: "task_comment",
    source_id: comment.id,
    source_label: task.title,
    text: comment.body,
    project_id: task.project_id,
    parent_type: "task",
    parent_id: task.id,
  });
  await flushPersistence(null);

  return { ok: true as const, comment };
}
