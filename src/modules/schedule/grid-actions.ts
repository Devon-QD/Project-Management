"use server";

/**
 * Typing a programme into the Gantt table (1.33): one save for a batch of
 * grid edits (a cell, a paste, a fill down, an indent), applied in order
 * with one reschedule at the end. Every edit goes through the same store
 * paths, permission checks and audit as the drawer and the Gantt drag.
 * The reply carries the exact edits that undo the batch; applying those
 * returns the edits that redo it.
 */

import { logAudit } from "@/lib/audit/log";
import { emitEvent } from "@/lib/events/emit";
import { trackTaskChanges } from "@/modules/notifications/task-change-notify";
import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import { requirePermission } from "@/lib/permissions/check";
import { addDaysIso, durationDays } from "@/lib/schedule/cpm";
import { countWorkingDays } from "@/lib/working-days";
import { requireSession } from "@/modules/auth/actions";
import { autoWbsNumberingEnabled, getProject } from "@/modules/projects/store";
import { holdHandSetStart, rescheduleProject } from "@/modules/schedule/auto-reschedule";
import { projectHasBaseline } from "@/modules/schedule/baselines";
import { buildGanttRows } from "@/modules/schedule/gantt-model";
import {
  indentParent,
  insertNode,
  outdentPlan,
  parseDateCell,
  parseDurationCell,
  parsePredecessorsCell,
  renumberedCodes,
  type OutlineNode,
} from "@/modules/schedule/grid-entry";
import { ensureElapsedCalendar } from "@/modules/schedule/elapsed-calendar";
import { getCalendar, taskWorkCalendar } from "@/modules/schedule/import/store";
import { projectHoursPerDay, resolveTaskDates, taskHoursPerDay } from "@/modules/schedule/part-day-server";
import { auditDateChange, changeTaskDatesWithSegments } from "@/modules/tasks/date-change-server";
import { wouldCreateCycle } from "@/modules/tasks/dependencies";
import { listTaskSegments } from "@/modules/schedule/segments-store";
import type { TaskSegment } from "@/lib/schedule/segments";
import {
  CLEAR_OVERDUE_FLAG,
  DRAFT_DATE_REASON,
  createTask,
  deleteTask,
  getTask,
  getTaskIncludingDeleted,
  listTasks,
  restoreTask,
  updateTask,
  updateTasksBulk,
  type Task,
  type TaskDependency,
} from "@/modules/tasks/store";

/** What a person does in the grid. */
export type GridUserOp =
  | {
      op: "create";
      /** Names the new task for later edits in the same batch. */
      key: string;
      title: string;
      parentId: string | null;
      /** Goes in above this task (same group); null = last in its group. */
      beforeId: string | null;
      duration?: string;
      start?: string;
      finish?: string;
      predecessors?: string;
    }
  | { op: "title"; taskId: string; title: string; version?: number }
  | { op: "duration"; taskId: string; text: string; version?: number }
  | { op: "start"; taskId: string; text: string; version?: number }
  | { op: "finish"; taskId: string; text: string; version?: number }
  | { op: "predecessors"; taskId: string; text: string; version?: number }
  | { op: "indent"; taskId: string }
  | { op: "outdent"; taskId: string }
  | { op: "delete"; taskId: string }
  /** Drag from one bar to another: `taskId` comes after `predId`. */
  | { op: "add-link"; taskId: string; predId: string; type?: TaskDependency["type"] };

/** Exact edits an undo or redo replays (no outline renumbering of their own). */
export type GridRawOp =
  | { op: "set-title"; taskId: string; title: string }
  | {
      op: "set-dates";
      taskId: string;
      start: string | null;
      finish: string | null;
      startTime: string | null;
      endTime: string | null;
      milestone: boolean;
      /** The pieces outright (1.35; [] = one piece); absent = the pieces follow the dates. */
      segments?: TaskSegment[];
    }
  /** Progress as reported (Update Project, 1.35). */
  | {
      op: "set-progress";
      taskId: string;
      progress: number;
      status: string;
      actualStart: string | null;
      actualFinish: string | null;
    }
  /** A task's constraint (Update Project, 1.35). */
  | { op: "set-constraint"; taskId: string; type: string | null; date: string | null }
  /** A task's calendar, and whether its duration is elapsed (1.36). */
  | { op: "set-calendar"; taskId: string; calendarId: string | null; elapsed: boolean }
  | { op: "set-links"; taskId: string; links: TaskDependency[] }
  | { op: "set-outline"; parents: { taskId: string; parentId: string | null }[]; codes: { taskId: string; code: string | null }[] }
  | { op: "remove"; taskId: string }
  | { op: "restore"; taskId: string };

export type GridOp = GridUserOp | GridRawOp;

export type GridEditResult =
  | {
      ok: true;
      /** Edits applied (all of them). */
      applied: number;
      /** New tasks by the key the grid gave them. */
      created: Record<string, string>;
      /** Replays to undo the batch, in order. */
      undo: GridRawOp[];
      /** Tasks the batch touched, as saved (before automatic scheduling). */
      tasks: Task[];
      /** Automatic tasks that moved after the batch. */
      rescheduled: number;
      message: string;
    }
  | {
      ok: false;
      error: "reason_required" | "invalid" | "conflict" | "not_found" | "partial";
      message: string;
      /** Edits applied before the one that failed (error "partial"). */
      applied?: number;
      created?: Record<string, string>;
      undo?: GridRawOp[];
      /** Which edit failed (its index in the batch). */
      at?: number;
    };

type StepResult = { ok: true; undo: GridRawOp[]; tasks: Task[]; outline?: boolean } | { ok: false; message: string };

// Update Project (1.35) saves a change per task of a whole programme.
const MAX_OPS = 20000;
const DATE_OPS = new Set(["duration", "start", "finish", "set-dates"]);
const STATUSES = new Set(["todo", "in_progress", "blocked", "done", "cancelled", "na"]);
const CONSTRAINTS = new Set(["ASAP", "ALAP", "SNET", "SNLT", "FNET", "FNLT", "MSO", "MFO"]);
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function fail(error: Extract<GridEditResult, { ok: false }>["error"], message: string, at?: number): GridEditResult {
  return { ok: false, error, message, ...(at != null ? { at } : {}) };
}

function opTaskId(op: GridOp): string | null {
  if ("taskId" in op) return op.taskId;
  return null;
}

/**
 * Apply a batch of grid edits to one project. A date change to a task that
 * already had dates needs `reason` once the project has a baseline; the
 * whole batch is checked before anything is saved, so the grid asks once.
 */
export async function applyGridEditsAction(input: {
  projectId: string;
  ops: GridOp[];
  reason?: string;
}): Promise<GridEditResult> {
  const session = await requireSession();
  const projectId = String(input.projectId ?? "");
  const ops = Array.isArray(input.ops) ? input.ops : [];
  if (!projectId || !ops.length) return fail("invalid", "Nothing to save.");
  if (ops.length > MAX_OPS) return fail("invalid", `Save at most ${MAX_OPS} changes at a time.`);
  const project = getProject(projectId);
  if (!project || project.org_id !== session.org_id) return fail("not_found", "Project not found.");

  // The grid is a planner's tool: it edits any task of the project.
  await requirePermission(session, "tasks.edit", { scopeNeeded: "project", projectId, entityType: "task" });
  if (ops.some((o) => o.op === "create")) {
    await requirePermission(session, "tasks.create", { projectId, entityType: "task" });
  }
  if (ops.some((o) => o.op === "delete" || o.op === "remove" || o.op === "restore")) {
    await requirePermission(session, "tasks.delete", { projectId, entityType: "task" });
  }

  await reloadSqlCollections(
    new Set([
      "tasks",
      "task_dependencies",
      "task_checklist_items",
      "task_date_changes",
      "task_status_events",
      "task_segments",
      // A status change keeps the task's At risk / Blocked episode in step (1.46).
      "task_status_updates",
      "task_risk_episodes",
    ]),
    { force: true }
  );

  // ---- Check the whole batch first.
  const reason = String(input.reason ?? "").trim().slice(0, 500);
  const createdKeys = new Set<string>();
  const firstVersion = new Map<string, number | undefined>();
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i]!;
    if (op.op === "create") {
      if (!op.key || createdKeys.has(op.key)) return fail("invalid", "Each new row needs its own key.", i);
      createdKeys.add(op.key);
      const title = String(op.title ?? "").trim();
      if (!title) return fail("invalid", "A new task needs a name.", i);
      if (title.length > 200) return fail("invalid", "Keep a task name under 200 characters.", i);
      if (op.parentId && !isProjectTask(op.parentId, projectId) && !createdKeys.has(op.parentId)) {
        return fail("invalid", "The summary for the new task is not in this project.", i);
      }
      continue;
    }
    if (op.op === "set-outline") {
      // Undo / redo of an outline move: every task named must be in this project.
      const named = [...op.parents.map((x) => x.taskId), ...op.parents.flatMap((x) => (x.parentId ? [x.parentId] : [])), ...op.codes.map((x) => x.taskId)];
      for (const tid of named) {
        if (createdKeys.has(tid)) continue;
        const t = getTaskIncludingDeleted(tid);
        if (!t || t.project_id !== projectId) return fail("not_found", "A task in this change is no longer in the project.", i);
      }
      continue;
    }
    const id = opTaskId(op);
    if (!id) return fail("invalid", "Unknown change.", i);
    if (createdKeys.has(id)) continue;
    const task = op.op === "restore" ? getTaskIncludingDeleted(id) : getTask(id);
    if (!task || task.project_id !== projectId) return fail("not_found", "A task in this change is no longer in the project.", i);
    if (op.op === "title" && !String(op.title ?? "").trim()) return fail("invalid", "A task needs a name.", i);
    if (op.op === "set-progress") {
      const pct = Number(op.progress);
      if (!Number.isFinite(pct) || pct < 0 || pct > 100) return fail("invalid", "Progress is 0–100%.", i);
      if (!STATUSES.has(op.status)) return fail("invalid", "Unknown status.", i);
      for (const d of [op.actualStart, op.actualFinish]) {
        if (d != null && !ISO_DAY.test(d)) return fail("invalid", "Actual dates are written 2027-02-01.", i);
      }
    }
    if (op.op === "set-calendar" && op.calendarId != null && getCalendar(op.calendarId)?.project_id !== projectId) {
      return fail("invalid", "That calendar is not in this project.", i);
    }
    if (op.op === "set-constraint") {
      if (op.type != null && !CONSTRAINTS.has(op.type)) return fail("invalid", "Unknown constraint.", i);
      if (op.date != null && !ISO_DAY.test(op.date)) return fail("invalid", "A constraint date is written 2027-02-01.", i);
    }
    if (op.op === "title" && String(op.title).trim().length > 200) {
      return fail("invalid", "Keep a task name under 200 characters.", i);
    }
    if ("version" in op && op.version != null && !firstVersion.has(id)) {
      firstVersion.set(id, op.version);
      if (task.version !== op.version) {
        return fail("conflict", `“${task.title}” was changed by someone else. Reload to see their change.`, i);
      }
    }
  }
  const baseline = projectHasBaseline(projectId);
  if (baseline && !reason) {
    const datedEdit = ops.some((op) => {
      if (!DATE_OPS.has(op.op)) return false;
      const id = opTaskId(op);
      if (!id || createdKeys.has(id)) return false;
      const t = getTask(id);
      return Boolean(t && (t.start_date || t.end_date));
    });
    if (datedEdit) {
      return fail("reason_required", "This project has a baseline: give a short reason for changing the dates.");
    }
  }
  const dateReason = reason || (baseline ? "" : DRAFT_DATE_REASON);

  // ---- Apply.
  // The project team hears what changed on the rows edited (1.54.0); tasks
  // automatic scheduling moves as a knock-on are not news of their own.
  const changeNotice = trackTaskChanges(
    projectId,
    ops.flatMap((op) => {
      if (op.op === "create" || op.op === "set-outline") return [];
      const id = opTaskId(op);
      return id && !createdKeys.has(id) ? [id] : [];
    })
  );
  const actor = { id: session.sub, name: session.full_name };
  const autoWbs = autoWbsNumberingEnabled(project);
  const created: Record<string, string> = {};
  const undo: GridRawOp[] = [];
  const touched = new Map<string, Task>();
  let outlineCache: { order: OutlineNode[]; wbs: Map<string, string> } | null = null;
  const outline = () => {
    if (!outlineCache) outlineCache = outlineOf(projectId);
    return outlineCache;
  };
  const dirtyOutline = () => {
    outlineCache = null;
  };
  const idOf = (ref: string) => created[ref] ?? ref;
  let applied = 0;
  let lastMoved = 0;

  for (let i = 0; i < ops.length; i++) {
    const op = ops[i]!;
    let res: StepResult;
    try {
      res = await applyOne(op);
    } catch (e) {
      res = { ok: false, message: e instanceof Error ? e.message : "Could not save that change." };
    }
    if (!res.ok) {
      const settled = await settle();
      return {
        ok: false,
        error: applied ? "partial" : "invalid",
        message: applied
          ? `Saved ${applied} of ${ops.length} changes. ${res.message}${settled}`
          : res.message,
        applied,
        created,
        undo: [...undo].reverse(),
        at: i,
      };
    }
    applied += 1;
    // Undo runs the inverse edits last-first.
    for (const u of res.undo) undo.push(u);
    for (const t of res.tasks) touched.set(t.id, t);
    if (res.outline) dirtyOutline();
  }
  const settledWords = await settle();
  return {
    ok: true,
    applied,
    created,
    undo: [...undo].reverse(),
    tasks: [...touched.values()].map((t) => getTask(t.id) ?? t),
    rescheduled: lastMoved,
    message: `Saved ${applied} change${applied === 1 ? "" : "s"}${settledWords}`,
  };

  // ------------------------------------------------------------ helpers

  async function settle(): Promise<string> {
    if (!applied) return "";
    const auto = await rescheduleProject(projectId, "edits in the Gantt table", { session });
    lastMoved = auto.moved.length;
    await changeNotice.notify(session, { source: "Gantt table" });
    await flushPersistence(null);
    return auto.moved.length
      ? ` · ${auto.moved.length} automatic task${auto.moved.length === 1 ? "" : "s"} followed`
      : "";
  }

  async function applyOne(op: GridOp): Promise<StepResult> {
    switch (op.op) {
      case "create":
        return createRow(op);
      case "title":
      case "set-title":
        return setTitle(idOf(op.taskId), op.title);
      case "duration":
        return setDuration(idOf(op.taskId), op.text);
      case "start":
        return setStart(idOf(op.taskId), op.text);
      case "finish":
        return setFinish(idOf(op.taskId), op.text);
      case "predecessors":
        return setPredecessors(idOf(op.taskId), op.text);
      case "set-links":
        return setLinks(idOf(op.taskId), op.links);
      case "add-link": {
        const succ = getTask(idOf(op.taskId));
        if (!succ) return { ok: false, message: "That task is gone." };
        const predId = idOf(op.predId);
        const pred = getTask(predId);
        if (!pred || pred.project_id !== projectId) return { ok: false, message: "Link to a task in this project." };
        const existing = succ.dependencies ?? [];
        if (existing.some((d) => d.depends_on_task_id === predId)) {
          return { ok: false, message: `“${succ.title}” already comes after “${pred.title}”.` };
        }
        return setLinks(succ.id, [...existing, { depends_on_task_id: predId, type: op.type ?? "FS", lag_days: 0 }]);
      }
      case "set-dates":
        return setDatesExact(op);
      case "set-progress":
        return setProgress(op);
      case "set-constraint":
        return setConstraint(op);
      case "set-calendar":
        return setCalendar(op);
      case "indent":
        return indent(idOf(op.taskId));
      case "outdent":
        return outdent(idOf(op.taskId));
      case "set-outline":
        return setOutline(op.parents, op.codes);
      case "delete":
        return removeRow(idOf(op.taskId), true);
      case "remove":
        return removeRow(idOf(op.taskId), false);
      case "restore":
        return restoreRow(idOf(op.taskId));
    }
  }

  async function createRow(op: Extract<GridUserOp, { op: "create" }>): Promise<StepResult> {
    const parentId = op.parentId ? idOf(op.parentId) : null;
    const beforeId = op.beforeId ? idOf(op.beforeId) : null;
    const before = outline();
    const PLACE = "\u0000new";
    const after = insertNode(before.order, { id: PLACE, parentId }, beforeId);
    const codes = autoWbs ? renumberedCodes(before.order, after, storedCodes(projectId)) : new Map<string, string>();
    // Dates first, so the task's own baseline is what it was made with.
    const at = after.findIndex((n) => n.id === PLACE);
    const above = at > 0 ? getTask(after[at - 1]!.id) : undefined;
    const typedStart = op.start?.trim() ? parseDateCell(op.start) : null;
    if (op.start?.trim() && !typedStart) {
      return { ok: false, message: `“${op.start}” is not a date. Write it as 2027-02-01 or 1 Feb 2027.` };
    }
    const start = typedStart ?? above?.start_date?.slice(0, 10) ?? new Date().toISOString().slice(0, 10);
    const cell = parseDurationCell(op.duration?.trim() ? op.duration : "1", taskHoursPerDay(projectId, null));
    if (!cell.ok) return { ok: false, message: cell.message };
    // An elapsed duration (1.36) puts the task on the project's Elapsed calendar.
    const elapsedCal = !cell.milestone && cell.elapsed ? ensureElapsedCalendar(projectId, session.org_id) : null;
    let end = start;
    let startTime: string | null = null;
    let endTime: string | null = null;
    if (!cell.milestone) {
      const r = resolveTaskDates(
        { project_id: projectId, calendar_id: elapsedCal?.id ?? null },
        { start_date: start, end_date: null, duration: cell.duration }
      );
      if (!r.ok) return { ok: false, message: r.message };
      end = r.end_date ?? start;
      startTime = r.start_time ?? null;
      endTime = r.end_time ?? null;
    }
    if (op.finish?.trim()) {
      const f = parseDateCell(op.finish);
      if (!f) return { ok: false, message: `“${op.finish}” is not a date. Write it as 2027-02-01 or 1 Feb 2027.` };
      if (f < start) return { ok: false, message: "The finish can't be before the start." };
      end = f;
      endTime = null;
    }
    // The project's "new tasks are" setting (1.23); a typed start holds as
    // "Start no earlier than", as in the new-task form.
    const autoMode = project!.default_schedule_mode === "auto";
    const task = createTask({
      org_id: session.org_id,
      project_id: projectId,
      title: op.title.trim(),
      parent_id: parentId,
      start_date: start,
      end_date: end,
      ...(startTime ? { start_time: startTime } : {}),
      ...(endTime ? { end_time: endTime } : {}),
      milestone: cell.milestone,
      ...(elapsedCal ? { calendar_id: elapsedCal.id, elapsed_duration: true } : {}),
      wbs_code: autoWbs ? (codes.get(PLACE) ?? null) : null,
      ...(autoMode
        ? {
            schedule_mode: "auto" as const,
            ...(typedStart ? { constraint_type: "SNET", constraint_date: typedStart } : {}),
          }
        : {}),
      actor,
    });
    created[op.key] = task.id;
    const prevCodes = renumber(codes, PLACE);
    await logAudit({
      session,
      org_id: session.org_id,
      action: "create",
      entity_type: "task",
      entity_id: task.id,
      entity_label: task.title,
      project_id: projectId,
      after_data: { ...task, source: "gantt-table" },
    });
    await emitEvent({
      session,
      org_id: session.org_id,
      event_key: "task.created",
      entity_type: "task",
      entity_id: task.id,
      project_id: projectId,
      payload: { title: task.title, parent_id: task.parent_id },
    });
    dirtyOutline();
    if (op.predecessors?.trim()) {
      const r = await setPredecessors(task.id, op.predecessors);
      if (!r.ok) return r;
    }
    // Undo takes the task away and puts the other rows' codes back.
    const undoOps: GridRawOp[] = [];
    if (prevCodes.length) undoOps.push({ op: "set-outline", parents: [], codes: prevCodes });
    undoOps.push({ op: "remove", taskId: task.id });
    return { ok: true, undo: undoOps, tasks: [getTask(task.id) ?? task], outline: true };
  }

  async function setTitle(taskId: string, title: string) {
    const before = getTask(taskId);
    if (!before) return { ok: false as const, message: "That task is gone." };
    const next = title.trim();
    // The store changes the task in place: keep the old name first.
    const prevTitle = before.title;
    if (next === prevTitle) return { ok: true as const, undo: [], tasks: [] };
    const res = updateTask(taskId, { title: next });
    if (!res.ok) return { ok: false as const, message: `Could not rename “${prevTitle}”.` };
    await logAudit({
      session,
      org_id: session.org_id,
      action: "update",
      entity_type: "task",
      entity_id: taskId,
      entity_label: next,
      project_id: projectId,
      before_data: { title: prevTitle },
      after_data: { title: next, source: "gantt-table" },
      changed_fields: ["title"],
    });
    return { ok: true as const, undo: [{ op: "set-title" as const, taskId, title: prevTitle }], tasks: [res.task] };
  }

  function isSummary(taskId: string) {
    return listTasks(projectId).some((t) => t.parent_id === taskId && !t.deleted_at);
  }

  function datesUndo(t: Task): GridRawOp {
    return {
      op: "set-dates",
      taskId: t.id,
      start: t.start_date,
      finish: t.end_date,
      startTime: t.start_time ?? null,
      endTime: t.end_time ?? null,
      milestone: Boolean(t.milestone),
    };
  }

  async function writeDates(
    before: Task,
    next: {
      start: string | null;
      finish: string | null;
      startTime?: string | null;
      endTime?: string | null;
      segments?: TaskSegment[];
    },
    opts?: { fresh?: boolean; hand?: boolean }
  ) {
    const res = changeTaskDatesWithSegments({
      task: before,
      start_date: next.start,
      end_date: next.finish,
      ...(next.segments !== undefined ? { segments: next.segments } : {}),
      ...(next.startTime !== undefined ? { start_time: next.startTime } : {}),
      ...(next.endTime !== undefined ? { end_time: next.endTime } : {}),
      reason: opts?.fresh ? "Dates first set" : dateReason || DRAFT_DATE_REASON,
      source: "gantt",
      actor,
    });
    if (!res.ok) {
      if (res.error === "unchanged") return { ok: true as const, task: before };
      const words: Record<string, string> = {
        date_locked: `The dates of “${before.title}” are locked.`,
        invalid_range: "The finish can't be before the start.",
        reason_required: "Give a short reason for changing the dates.",
        conflict: `“${before.title}” was changed by someone else.`,
      };
      return { ok: false as const, message: words[res.error] ?? `Could not change “${before.title}”.` };
    }
    await auditDateChange(session, res);
    if (opts?.hand !== false) await holdHandSetStart(session, before, res.task, "gantt");
    return { ok: true as const, task: getTask(res.task.id) ?? res.task };
  }

  async function setDuration(taskId: string, text: string, opts?: { fresh?: boolean }) {
    const before = getTask(taskId);
    if (!before) return { ok: false as const, message: "That task is gone." };
    if (isSummary(taskId)) return { ok: false as const, message: `“${before.title}” is a summary: its dates come from its subtasks.` };
    // A working duration typed on an elapsed task takes it back to the project calendar.
    const hpd = taskHoursPerDay(projectId, before.elapsed_duration ? null : before.calendar_id);
    const cell = parseDurationCell(text, hpd);
    if (!cell.ok) return { ok: false as const, message: cell.message };
    const start = before.start_date?.slice(0, 10) ?? new Date().toISOString().slice(0, 10);
    const snapshot = { ...before };
    if (cell.milestone) {
      const r = await writeDates(before, { start, finish: start, startTime: null, endTime: null }, { ...opts, hand: false });
      if (!r.ok) return r;
      if (!before.milestone) updateTask(taskId, { milestone: true });
      return { ok: true as const, undo: [datesUndo(snapshot)], tasks: [getTask(taskId) ?? r.task] };
    }
    // Elapsed (1.36): switch calendars first, so the dates resolve on the new one.
    const undoCal: GridRawOp[] = [];
    let current = before;
    const wantElapsed = Boolean(cell.elapsed);
    if (wantElapsed !== Boolean(before.elapsed_duration)) {
      const calendarId = wantElapsed ? ensureElapsedCalendar(projectId, session.org_id).id : null;
      const c = await setCalendar({ op: "set-calendar", taskId, calendarId, elapsed: wantElapsed });
      if (!c.ok) return c;
      undoCal.push(...c.undo);
      current = c.tasks[0]!;
    }
    const resolved = resolveTaskDates(current, {
      start_date: start,
      end_date: before.end_date,
      start_time: before.start_time ?? null,
      end_time: before.end_time ?? null,
      duration: cell.duration,
    });
    if (!resolved.ok) return { ok: false as const, message: resolved.message };
    const r = await writeDates(
      current,
      { start: resolved.start_date, finish: resolved.end_date, startTime: resolved.start_time, endTime: resolved.end_time },
      { ...opts, hand: false }
    );
    if (!r.ok) return r;
    if (before.milestone) updateTask(taskId, { milestone: false });
    // Undo runs last-first: the dates go back, then the calendar.
    return { ok: true as const, undo: [...undoCal, datesUndo(snapshot)], tasks: [getTask(taskId) ?? r.task] };
  }

  async function setCalendar(op: Extract<GridRawOp, { op: "set-calendar" }>) {
    const before = getTask(idOf(op.taskId));
    if (!before) return { ok: false as const, message: "That task is gone." };
    const prev: GridRawOp = {
      op: "set-calendar",
      taskId: before.id,
      calendarId: before.calendar_id ?? null,
      elapsed: Boolean(before.elapsed_duration),
    };
    const prevData = { calendar_id: before.calendar_id ?? null, elapsed_duration: Boolean(before.elapsed_duration) };
    const res = updateTask(
      before.id,
      { calendar_id: op.calendarId, elapsed_duration: op.elapsed ? true : null } as Partial<Task>,
      undefined,
      { actor }
    );
    if (!res.ok) return { ok: false as const, message: `Could not update “${before.title}”.` };
    await logAudit({
      session,
      org_id: session.org_id,
      action: "update",
      entity_type: "task",
      entity_id: before.id,
      entity_label: res.task.title,
      project_id: projectId,
      before_data: prevData,
      after_data: {
        calendar_id: res.task.calendar_id ?? null,
        elapsed_duration: Boolean(res.task.elapsed_duration),
        source: input.reason ? input.reason : "gantt-table",
      },
      changed_fields: ["calendar_id", "elapsed_duration"],
    });
    return { ok: true as const, undo: [prev], tasks: [res.task] };
  }

  async function setStart(taskId: string, text: string, opts?: { fresh?: boolean }) {
    const before = getTask(taskId);
    if (!before) return { ok: false as const, message: "That task is gone." };
    if (isSummary(taskId)) return { ok: false as const, message: `“${before.title}” is a summary: its dates come from its subtasks.` };
    const day = parseDateCell(text);
    if (!day) return { ok: false as const, message: `“${text}” is not a date. Write it as 2027-02-01 or 1 Feb 2027.` };
    const snapshot = { ...before };
    // The duration stays: working days on the task's calendar, as in Project.
    let finish: string | null = day;
    if (before.start_date && before.end_date) {
      if (before.milestone) {
        finish = day;
      } else {
        const cal = taskWorkCalendar(projectId, before.calendar_id);
        const days = Math.max(1, countWorkingDays(before.start_date.slice(0, 10), before.end_date.slice(0, 10), cal));
        const resolved = resolveTaskDates(before, {
          start_date: day,
          end_date: null,
          start_time: before.start_time ?? null,
          end_time: null,
          duration: String(days),
        });
        finish = resolved.ok ? resolved.end_date : addDaysIso(day, durationDays(before.start_date, before.end_date));
      }
    }
    const r = await writeDates(before, { start: day, finish }, opts);
    if (!r.ok) return r;
    return { ok: true as const, undo: [datesUndo(snapshot)], tasks: [r.task] };
  }

  async function setFinish(taskId: string, text: string, opts?: { fresh?: boolean }) {
    const before = getTask(taskId);
    if (!before) return { ok: false as const, message: "That task is gone." };
    if (isSummary(taskId)) return { ok: false as const, message: `“${before.title}” is a summary: its dates come from its subtasks.` };
    const day = parseDateCell(text);
    if (!day) return { ok: false as const, message: `“${text}” is not a date. Write it as 2027-02-01 or 1 Feb 2027.` };
    const start = before.start_date?.slice(0, 10) ?? day;
    if (day < start) return { ok: false as const, message: "The finish can't be before the start." };
    const snapshot = { ...before };
    const r = await writeDates(before, { start, finish: day }, { ...opts, hand: false });
    if (!r.ok) return r;
    if (before.milestone && day !== start) updateTask(taskId, { milestone: false });
    return { ok: true as const, undo: [datesUndo(snapshot)], tasks: [getTask(taskId) ?? r.task] };
  }

  async function setDatesExact(op: Extract<GridRawOp, { op: "set-dates" }>) {
    const before = getTask(idOf(op.taskId));
    if (!before) return { ok: false as const, message: "That task is gone." };
    const snapshot = { ...before };
    const piecesBefore = op.segments !== undefined ? listTaskSegments(before.id) : null;
    const r = await writeDates(
      before,
      { start: op.start, finish: op.finish, startTime: op.startTime, endTime: op.endTime, segments: op.segments },
      { hand: false }
    );
    if (!r.ok) return r;
    if (Boolean(before.milestone) !== op.milestone) updateTask(before.id, { milestone: op.milestone });
    const back = datesUndo(snapshot);
    if (piecesBefore) (back as Extract<GridRawOp, { op: "set-dates" }>).segments = piecesBefore;
    return { ok: true as const, undo: [back], tasks: [getTask(before.id) ?? r.task] };
  }

  async function setProgress(op: Extract<GridRawOp, { op: "set-progress" }>) {
    const before = getTask(idOf(op.taskId));
    if (!before) return { ok: false as const, message: "That task is gone." };
    const prev: GridRawOp = {
      op: "set-progress",
      taskId: before.id,
      progress: before.progress ?? 0,
      status: before.status,
      actualStart: before.actual_start ?? null,
      actualFinish: before.actual_finish ?? null,
    };
    const prevData = { progress: before.progress, status: before.status, actual_start: before.actual_start ?? null, actual_finish: before.actual_finish ?? null };
    const patch: Partial<Task> = {
      progress: Math.round(op.progress),
      status: op.status as Task["status"],
      actual_start: op.actualStart,
      actual_finish: op.actualFinish,
      ...(op.status === "done" && before.overdue_flag_reason ? CLEAR_OVERDUE_FLAG : {}),
    };
    const res = updateTask(before.id, patch, undefined, { actor });
    if (!res.ok) return { ok: false as const, message: `Could not update “${before.title}”.` };
    await logAudit({
      session,
      org_id: session.org_id,
      action: "update",
      entity_type: "task",
      entity_id: before.id,
      entity_label: res.task.title,
      project_id: projectId,
      before_data: prevData,
      after_data: {
        progress: res.task.progress,
        status: res.task.status,
        actual_start: res.task.actual_start ?? null,
        actual_finish: res.task.actual_finish ?? null,
        source: input.reason ? input.reason : "gantt-table",
      },
      changed_fields: (["progress", "status", "actual_start", "actual_finish"] as const).filter(
        (k) => (prevData[k] ?? null) !== (res.task[k] ?? null)
      ),
    });
    return { ok: true as const, undo: [prev], tasks: [res.task] };
  }

  async function setConstraint(op: Extract<GridRawOp, { op: "set-constraint" }>) {
    const before = getTask(idOf(op.taskId));
    if (!before) return { ok: false as const, message: "That task is gone." };
    const prev: GridRawOp = {
      op: "set-constraint",
      taskId: before.id,
      type: before.constraint_type ?? null,
      date: before.constraint_date ?? null,
    };
    const prevData = { constraint_type: before.constraint_type ?? null, constraint_date: before.constraint_date ?? null };
    const res = updateTask(before.id, { constraint_type: op.type, constraint_date: op.date } as Partial<Task>, undefined, { actor });
    if (!res.ok) return { ok: false as const, message: `Could not update “${before.title}”.` };
    await logAudit({
      session,
      org_id: session.org_id,
      action: "update",
      entity_type: "task",
      entity_id: before.id,
      entity_label: res.task.title,
      project_id: projectId,
      before_data: prevData,
      after_data: {
        constraint_type: res.task.constraint_type ?? null,
        constraint_date: res.task.constraint_date ?? null,
        source: input.reason ? input.reason : "gantt-table",
      },
      changed_fields: ["constraint_type", "constraint_date"],
    });
    return { ok: true as const, undo: [prev], tasks: [res.task] };
  }

  async function setPredecessors(taskId: string, text: string) {
    const before = getTask(taskId);
    if (!before) return { ok: false as const, message: "That task is gone." };
    const cell = parsePredecessorsCell(text, projectHoursPerDay(projectId));
    if (!cell.ok) return { ok: false as const, message: cell.message };
    const { wbs } = outline();
    const byWbs = new Map<string, string>();
    for (const [id, code] of wbs) if (!byWbs.has(code)) byWbs.set(code, id);
    const links: TaskDependency[] = [];
    for (const l of cell.links) {
      const predId = byWbs.get(l.ref);
      if (!predId) return { ok: false as const, message: `No task has the WBS ${l.ref} in this project.` };
      links.push({
        depends_on_task_id: predId,
        type: l.type,
        lag_days: l.lagDays,
        ...(l.lagHours != null ? { lag_unit: l.lagUnit ?? ("h" as const), lag_hours: l.lagHours } : {}),
      });
    }
    return setLinks(taskId, links);
  }

  async function setLinks(taskId: string, links: TaskDependency[]) {
    const before = getTask(taskId);
    if (!before) return { ok: false as const, message: "That task is gone." };
    const tasks = listTasks(projectId);
    const graph = tasks.map((t) => (t.id === taskId ? { id: t.id, dependencies: [] as TaskDependency[] } : t));
    const self = graph.find((g) => g.id === taskId)!;
    const clean: TaskDependency[] = [];
    for (const l of links) {
      const pred = tasks.find((t) => t.id === l.depends_on_task_id);
      if (!pred) return { ok: false as const, message: "A predecessor is no longer in this project." };
      if (wouldCreateCycle(graph, taskId, pred.id)) {
        return {
          ok: false as const,
          message:
            pred.id === taskId
              ? `“${before.title}” can't come after itself.`
              : `That would make a loop: “${pred.title}” already comes after “${before.title}”.`,
        };
      }
      const link: TaskDependency = {
        depends_on_task_id: pred.id,
        type: l.type ?? "FS",
        lag_days: l.lag_days ?? 0,
        ...((l.lag_unit === "h" || l.lag_unit === "ed" || l.lag_unit === "eh") && typeof l.lag_hours === "number"
          ? { lag_unit: l.lag_unit, lag_hours: l.lag_hours }
          : {}),
      };
      clean.push(link);
      self.dependencies.push(link);
    }
    const prev = (before.dependencies ?? []).map((d) => ({
      depends_on_task_id: d.depends_on_task_id,
      type: d.type,
      lag_days: d.lag_days,
      ...(d.lag_unit ? { lag_unit: d.lag_unit } : {}),
      ...(d.lag_hours != null ? { lag_hours: d.lag_hours } : {}),
    }));
    if (sameLinks(prev, clean)) return { ok: true as const, undo: [], tasks: [] };
    const res = updateTask(taskId, { dependencies: clean });
    if (!res.ok) return { ok: false as const, message: `Could not change the links of “${before.title}”.` };
    await logAudit({
      session,
      org_id: session.org_id,
      action: "dependencies_changed",
      entity_type: "task",
      entity_id: taskId,
      entity_label: before.title,
      project_id: projectId,
      before_data: { dependencies: prev },
      after_data: { dependencies: clean, source: "gantt-table" },
      changed_fields: ["dependencies"],
    });
    return { ok: true as const, undo: [{ op: "set-links" as const, taskId, links: prev }], tasks: [res.task] };
  }

  /** Writes new codes; returns the codes they replace (for undo). */
  function renumber(codes: ReadonlyMap<string, string>, skip?: string) {
    const entries: { id: string; patch: Partial<Task> }[] = [];
    const prev: { taskId: string; code: string | null }[] = [];
    for (const [id, code] of codes) {
      if (id === skip) continue;
      const t = getTask(id);
      if (!t || (t.wbs_code ?? null) === code) continue;
      prev.push({ taskId: id, code: t.wbs_code ?? null });
      entries.push({ id, patch: { wbs_code: code } });
    }
    if (entries.length) updateTasksBulk(entries, { actor });
    return prev;
  }

  async function moveInOutline(
    taskId: string,
    parents: { taskId: string; parentId: string | null }[],
    what: string
  ) {
    const before = outline();
    const task = getTask(taskId)!;
    const prevParents = parents.map((p) => ({ taskId: p.taskId, parentId: getTask(p.taskId)?.parent_id ?? null }));
    const newParent = new Map(parents.map((p) => [p.taskId, p.parentId]));
    const after = before.order.map((n) => (newParent.has(n.id) ? { id: n.id, parentId: newParent.get(n.id)! } : n));
    const codes = autoWbs ? renumberedCodes(before.order, after, storedCodes(projectId)) : new Map<string, string>();
    const entries = parents.map((p) => ({ id: p.taskId, patch: { parent_id: p.parentId } as Partial<Task> }));
    updateTasksBulk(entries, { actor });
    const prevCodes = renumber(codes);
    await logAudit({
      session,
      org_id: session.org_id,
      action: "update",
      entity_type: "task",
      entity_id: taskId,
      entity_label: task.title,
      project_id: projectId,
      before_data: { parents: prevParents, wbs: prevCodes },
      after_data: {
        parents,
        wbs: [...codes].map(([id, code]) => ({ taskId: id, code })),
        reason: `${what} in the Gantt table`,
      },
      changed_fields: ["parent_id", ...(codes.size ? ["wbs_code"] : [])],
    });
    dirtyOutline();
    return {
      ok: true as const,
      undo: [{ op: "set-outline" as const, parents: prevParents, codes: prevCodes }],
      tasks: [getTask(taskId) ?? task],
      outline: true,
    };
  }

  async function indent(taskId: string) {
    const task = getTask(taskId);
    if (!task) return { ok: false as const, message: "That task is gone." };
    const parent = indentParent(outline().order, taskId);
    if (!parent) return { ok: false as const, message: `“${task.title}” has no task above it at its level to go under.` };
    return moveInOutline(taskId, [{ taskId, parentId: parent }], "Indented");
  }

  async function outdent(taskId: string) {
    const task = getTask(taskId);
    if (!task) return { ok: false as const, message: "That task is gone." };
    const plan = outdentPlan(outline().order, taskId);
    if (!plan) return { ok: false as const, message: `“${task.title}” is already at the top level.` };
    return moveInOutline(
      taskId,
      [{ taskId, parentId: plan.parentId }, ...plan.adopted.map((id) => ({ taskId: id, parentId: taskId }))],
      "Outdented"
    );
  }

  async function setOutline(
    parents: { taskId: string; parentId: string | null }[],
    codes: { taskId: string; code: string | null }[]
  ) {
    const prevParents = parents
      .map((p) => ({ taskId: idOf(p.taskId), parentId: p.parentId ? idOf(p.parentId) : null }))
      .filter((p) => getTask(p.taskId))
      .map((p) => ({ next: p, prev: { taskId: p.taskId, parentId: getTask(p.taskId)!.parent_id ?? null } }));
    if (prevParents.length) {
      updateTasksBulk(
        prevParents.map((p) => ({ id: p.next.taskId, patch: { parent_id: p.next.parentId } })),
        { actor }
      );
    }
    const prevCodes: { taskId: string; code: string | null }[] = [];
    const entries: { id: string; patch: Partial<Task> }[] = [];
    for (const c of codes) {
      const t = getTask(idOf(c.taskId));
      if (!t) continue;
      prevCodes.push({ taskId: t.id, code: t.wbs_code ?? null });
      entries.push({ id: t.id, patch: { wbs_code: c.code } });
    }
    if (entries.length) updateTasksBulk(entries, { actor });
    if (prevParents.length || entries.length) {
      await logAudit({
        session,
        org_id: session.org_id,
        action: "update",
        entity_type: "project",
        entity_id: projectId,
        entity_label: project!.name,
        project_id: projectId,
        before_data: { parents: prevParents.map((p) => p.prev), wbs: prevCodes },
        after_data: { parents: prevParents.map((p) => p.next), wbs: codes, reason: "Undo or redo in the Gantt table" },
        changed_fields: ["parent_id", "wbs_code"],
      });
    }
    return {
      ok: true as const,
      undo: [{ op: "set-outline" as const, parents: prevParents.map((p) => p.prev), codes: prevCodes }],
      tasks: [],
      outline: true,
    };
  }

  async function removeRow(taskId: string, renumberAfter: boolean) {
    const task = getTask(taskId);
    if (!task) return { ok: true as const, undo: [], tasks: [] };
    if (isSummary(taskId)) {
      return { ok: false as const, message: `“${task.title}” has subtasks: delete or move them first.` };
    }
    const before = outline();
    const snapshot = { ...task };
    const res = deleteTask(taskId);
    if (!res.ok) return { ok: false as const, message: `Could not delete “${task.title}”.` };
    await logAudit({
      session,
      org_id: session.org_id,
      action: "delete",
      entity_type: "task",
      entity_id: taskId,
      entity_label: task.title,
      project_id: projectId,
      before_data: snapshot,
      after_data: { ...res.task, source: "gantt-table" },
      changed_fields: ["deleted_at"],
    });
    let prevCodes: { taskId: string; code: string | null }[] = [];
    if (renumberAfter && autoWbs) {
      const after = before.order.filter((n) => n.id !== taskId);
      prevCodes = renumber(renumberedCodes(before.order, after, storedCodes(projectId)));
    }
    dirtyOutline();
    const undoOps: GridRawOp[] = [{ op: "restore", taskId }];
    if (prevCodes.length) undoOps.unshift({ op: "set-outline", parents: [], codes: prevCodes });
    return { ok: true as const, undo: undoOps, tasks: [], outline: true };
  }

  async function restoreRow(taskId: string) {
    const gone = getTaskIncludingDeleted(taskId);
    if (!gone) return { ok: false as const, message: "That task can't be restored." };
    const res = restoreTask(taskId);
    if (!res.ok) return { ok: false as const, message: `Could not restore “${gone.title}”.` };
    await logAudit({
      session,
      org_id: session.org_id,
      action: "restore",
      entity_type: "task",
      entity_id: taskId,
      entity_label: gone.title,
      project_id: projectId,
      after_data: { ...res.task, source: "gantt-table" },
      changed_fields: ["deleted_at"],
    });
    dirtyOutline();
    return { ok: true as const, undo: [{ op: "remove" as const, taskId }], tasks: [res.task], outline: true };
  }
}

function isProjectTask(id: string, projectId: string) {
  const t = getTask(id);
  return Boolean(t && t.project_id === projectId);
}

/** Live tasks in the order the table shows them (no collapse), with the WBS it shows. */
function outlineOf(projectId: string): { order: OutlineNode[]; wbs: Map<string, string> } {
  const rows = buildGanttRows(listTasks(projectId), new Set());
  const ids = new Set(rows.map((r) => r.task.id));
  const order = rows.map((r) => ({
    id: r.task.id,
    parentId: r.task.parent_id && ids.has(r.task.parent_id) ? r.task.parent_id : null,
  }));
  return { order, wbs: new Map(rows.map((r) => [r.task.id, r.wbs])) };
}

function storedCodes(projectId: string): Map<string, string | null> {
  return new Map(listTasks(projectId).map((t) => [t.id, t.wbs_code ?? null]));
}

function sameLinks(a: readonly TaskDependency[], b: readonly TaskDependency[]) {
  if (a.length !== b.length) return false;
  const key = (d: TaskDependency) =>
    `${d.depends_on_task_id}|${d.type ?? "FS"}|${d.lag_days ?? 0}|${d.lag_unit === "h" || d.lag_unit === "ed" || d.lag_unit === "eh" ? `${d.lag_unit}${d.lag_hours}` : ""}`;
  const sa = a.map(key).sort();
  const sb = b.map(key).sort();
  return sa.every((k, i) => k === sb[i]);
}
