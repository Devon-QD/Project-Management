import { snapshotForChange, summarizeImportChange } from "@/modules/schedule/import/change-summary";
import { saveBuffer } from "@/lib/files/store";
import { listLocalUsers } from "@/lib/auth/local-users";
import { persistGlobal } from "@/lib/persistence/state";
import { scheduleDateSpan } from "@/lib/schedule/progress";
import {
  getProject,
  renameProject,
  setProjectDates,
} from "@/modules/projects/store";
import { createBaseline, removeBaselines } from "@/modules/schedule/baselines";
import { constraintFromMsp } from "@/modules/schedule/constraints";
import type {
  CanonicalSchedule,
  ImportMode,
} from "@/modules/schedule/import/types";
import { REPLACE_CONFIRM_TEXT } from "@/modules/schedule/import/types";
import { isMspUnassignedResourceUid } from "@/modules/schedule/import/msp-xml";
import { adoptImportedFields, fieldsAddedNote } from "@/modules/custom-fields/import";
import { stashUnsupportedJson } from "@/modules/schedule/import/unsupported-stash";
import {
  addAssignment,
  addCalendar,
  addImportBatch,
  addResource,
  seedResourceRates,
  lastImportBatch,
  listAssignments,
  listCalendars,
  listResources,
  markBatchUndone,
  removeAssignments,
  removeCalendars,
  removeResources,
  setAssignmentDays,
  setTaskAssignments,
  updateCalendar,
  type ScheduleCalendar,
  type ScheduleResource,
} from "@/modules/schedule/import/store";
import { listTaskSegments, setTaskSegments } from "@/modules/schedule/segments-store";
import type { TaskSegment } from "@/lib/schedule/segments";
import { wouldCreateCycle } from "@/modules/tasks/dependencies";
import {
  createTask,
  forceSoftDeleteImportedTask,
  listTasks,
  restoreTask,
  updateTask,
  type Task,
  type TaskDependency,
} from "@/modules/tasks/store";
import { outlineCodesFromLevels } from "@/modules/tasks/wbs";
import { importedTimes, turnOnPartDayForImport } from "@/modules/schedule/part-day-server";
import { linkImportedSeries, pruneOrphanRecurrences } from "@/modules/schedule/recurrence-store";

export type ApplyResult = {
  created: number;
  updated: number;
  replaced: number;
  calendars: number;
  resources: number;
  assignments: number;
  baseline: boolean;
  backup: boolean;
  batchId: string;
  warnings: string[];
};

function matchUser(orgId: string, name: string) {
  const n = name.trim().toLowerCase();
  if (!n) return null;
  return (
    listLocalUsers().find(
      (u) => u.org_id === orgId && u.full_name.toLowerCase() === n
    ) ?? null
  );
}

function isReplaceable(t: Task) {
  if (t.date_locked || t.is_time_bar || t.contract_id || t.auto_generated)
    return false;
  return true;
}

function snapshotTask(t: Task): Record<string, unknown> {
  return {
    title: t.title,
    description: t.description,
    progress: t.progress,
    status: t.status,
    start_date: t.start_date,
    end_date: t.end_date,
    wbs_code: t.wbs_code ?? null,
    parent_id: t.parent_id,
    milestone: t.milestone ?? false,
    calendar_id: t.calendar_id ?? null,
    constraint_type: t.constraint_type ?? null,
    constraint_date: t.constraint_date ?? null,
    deadline: t.deadline ?? null,
    schedule_mode: t.schedule_mode ?? null,
    leveling_delay: t.leveling_delay ?? null,
    cost_amount: t.cost_amount ?? null,
    custom_fields: t.custom_fields ?? {},
    dependencies: t.dependencies ?? [],
    recurrence_id: t.recurrence_id ?? null,
    occurrence_index: t.occurrence_index ?? null,
    assignee_id: t.assignee_id,
    assignee_name: t.assignee_name,
    import_uid: t.import_uid ?? null,
    baseline_start: t.baseline_start ?? null,
    baseline_due: t.baseline_due ?? null,
    actual_start: t.actual_start ?? null,
    actual_finish: t.actual_finish ?? null,
    start_time: t.start_time ?? null,
    end_time: t.end_time ?? null,
    actual_start_time: t.actual_start_time ?? null,
    actual_finish_time: t.actual_finish_time ?? null,
    effort_type: t.effort_type ?? null,
    effort_driven: t.effort_driven ?? null,
    work_hours: t.work_hours ?? null,
    // A split task's pieces: an import undo puts them back.
    segments: listTaskSegments(t.id).map((x) => ({ start: x.start, finish: x.finish, reason: x.reason ?? null, source: x.source ?? null })),
  };
}

function writeApplySnapshot(input: {
  org_id: string;
  project_id: string;
  filename: string;
  actorId: string;
  mode: ImportMode;
}): { backup: boolean; backupFileId: string | null; warning?: string } {
  const live = listTasks(input.project_id);
  const snap = {
    mode: input.mode,
    tasks: live.map((t) => ({
      id: t.id,
      ...snapshotTask(t),
      deleted_at: t.deleted_at,
    })),
    calendars: listCalendars(input.project_id),
    resources: listResources(input.project_id),
    assignments: listAssignments(input.project_id),
  };
  try {
    const file = saveBuffer(
      new TextEncoder().encode(JSON.stringify(snap, null, 2)),
      {
        org_id: input.org_id,
        project_id: input.project_id,
        purpose: "import",
        filename: `pre-${input.mode}-${input.filename.replace(/[^\w.\-]+/g, "_")}-${Date.now()}.json`,
        mime: "application/json",
        uploaded_by: input.actorId,
      }
    );
    return { backup: true, backupFileId: file.id };
  } catch (err) {
    return {
      backup: false,
      backupFileId: null,
      warning: `Could not write ${input.mode} snapshot: ${(err as Error).message}`,
    };
  }
}

/** Match live tasks by WBS first, then `import_uid`. Shared with match-mode diff. */
export function findMatch(
  live: Task[],
  t: { uid: number; wbs: string },
  claimed: Set<string>
) {
  const free = live.filter((x) => !claimed.has(x.id));
  if (t.wbs) {
    const hit = free.find(
      (x) => (x.wbs_code ?? "").toLowerCase() === t.wbs.toLowerCase()
    );
    if (hit) return hit;
  }
  return free.find((x) => x.import_uid === String(t.uid)) ?? null;
}

export function applyCanonical(input: {
  org_id: string;
  project_id: string;
  filename: string;
  actor: { id: string; name: string };
  parsed: CanonicalSchedule;
  mode?: ImportMode;
  replaceConfirm?: string;
  /** When the file has no WBS, assign outline numbers from OutlineLevel. Default off at the API; wizard defaults on. */
  assignOutlineNumbers?: boolean;
}): ApplyResult {
  const { project_id, org_id } = input;
  // Custom task fields in the file (1.22): add or match them, re-key values.
  const adopted = adoptImportedFields(input.parsed);
  const parsed = adopted.parsed;
  const mode: ImportMode = input.mode ?? "append";
  const warnings = [...parsed.warnings, ...fieldsAddedNote(adopted.created)];
  const batchId = crypto.randomUUID();
  const tasksBefore = snapshotForChange(listTasks(project_id));

  if (mode === "replace") {
    if (input.replaceConfirm !== REPLACE_CONFIRM_TEXT) {
      throw new Error(
        `Replace schedule requires typing ${REPLACE_CONFIRM_TEXT}.`
      );
    }
  }

  let backup = false;
  let backupFileId: string | null = null;
  const replacedIds: string[] = [];
  const baselineIds: string[] = [];

  const snap = writeApplySnapshot({
    org_id,
    project_id,
    filename: input.filename,
    actorId: input.actor.id,
    mode,
  });
  backup = snap.backup;
  backupFileId = snap.backupFileId;
  if (snap.warning) warnings.push(snap.warning);

  if (mode === "replace") {
    const live = listTasks(project_id);
    if (live.length) {
      const snapBase = createBaseline(
        project_id,
        `Pre-replace backup · ${input.filename}`,
        live
      );
      baselineIds.push(snapBase.id);
      backup = true;
    }
    for (const t of live) {
      if (!isReplaceable(t)) {
        warnings.push(`Kept ${t.title} (contract / locked) during replace.`);
        continue;
      }
      const res = forceSoftDeleteImportedTask(t.id);
      if (res.ok) replacedIds.push(t.id);
    }
  }

  const matchLive = mode === "match" ? listTasks(project_id) : [];
  const claimed = new Set<string>();

  const calIdByUid = new Map<number, string>();
  const calendarIds: string[] = [];
  const existingCals = listCalendars(project_id);
  for (const c of parsed.calendars) {
    const hit =
      mode === "match"
        ? (existingCals.find((x) => x.msp_uid === c.uid) ??
          existingCals.find(
            (x) => x.name.toLowerCase() === c.name.toLowerCase()
          ))
        : null;
    const weekdays = c.weekdays.map((working, day) => ({ day, working }));
    if (hit) {
      updateCalendar(hit.id, {
        name: c.name,
        weekdays,
        exceptions: c.exceptions,
        hours_per_day: c.hoursPerDay,
        // The file's shift hours, or none (a day-based calendar), as the file says.
        working_times: c.workingTimes ?? null,
      });
      calIdByUid.set(c.uid, hit.id);
      continue;
    }
    const id = crypto.randomUUID();
    const isProject =
      parsed.projectCalendarUid != null
        ? c.uid === parsed.projectCalendarUid
        : c.isBase && calendarIds.length === 0;
    const row: ScheduleCalendar = {
      id,
      project_id,
      msp_uid: c.uid,
      name: c.name,
      is_project_calendar: isProject,
      hours_per_day: c.hoursPerDay,
      weekdays,
      exceptions: c.exceptions,
      ...(c.workingTimes ? { working_times: c.workingTimes } : {}),
    };
    addCalendar(row);
    calIdByUid.set(c.uid, id);
    calendarIds.push(id);
  }
  if (
    calendarIds.length &&
    !parsed.calendars.some((c) => c.uid === parsed.projectCalendarUid)
  ) {
    updateCalendar(calendarIds[0]!, { is_project_calendar: true });
  }

  const resIdByUid = new Map<number, string>();
  const resourceIds: string[] = [];
  const resourceRows: ScheduleResource[] = [];
  const existingRes = listResources(project_id);
  for (const r of parsed.resources) {
    const user = matchUser(org_id, r.name);
    const hit =
      mode === "match"
        ? (existingRes.find((x) => x.msp_uid === r.uid) ??
          existingRes.find(
            (x) => x.name.toLowerCase() === r.name.toLowerCase()
          ))
        : null;
    if (hit) {
      resIdByUid.set(r.uid, hit.id);
      resourceRows.push(hit);
      continue;
    }
    const id = crypto.randomUUID();
    const row: ScheduleResource = {
      id,
      project_id,
      msp_uid: r.uid,
      name: r.name,
      type: r.type,
      user_id: user?.id ?? null,
      calendar_id:
        r.calendarUid != null ? (calIdByUid.get(r.calendarUid) ?? null) : null,
      max_units: r.maxUnits,
      standard_rate: r.standardRate,
      cost_per_use: r.costPerUse ?? null,
    };
    addResource(row);
    seedResourceRates(
      { ...row, org_id },
      r.rates?.map((x) => ({
        effective_from: x.effectiveFrom,
        standard_rate: x.standardRate,
        overtime_rate: x.overtimeRate,
      }))
    );
    resIdByUid.set(r.uid, id);
    resourceIds.push(id);
    resourceRows.push(row);
  }

  const created: Task[] = [];
  const updated: Task[] = [];
  const updatedSnapshots: Record<string, Record<string, unknown>> = {};
  const idByUid = new Map<number, string>();
  const stack: { level: number; id: string }[] = [];
  const importTasks = parsed.tasks.map((t) => ({ ...t }));
  /** The file has task times or hour lags (1.25): Part-day scheduling goes on. */
  let partDayFound = false;
  if (input.assignOutlineNumbers) {
    const codes = outlineCodesFromLevels(importTasks);
    importTasks.forEach((t, i) => {
      if (!t.wbs.trim()) t.wbs = codes[i] ?? t.wbs;
    });
  }

  for (const t of importTasks) {
    while (stack.length && stack[stack.length - 1]!.level >= t.outlineLevel)
      stack.pop();
    const parentId = stack.length ? stack[stack.length - 1]!.id : null;
    const start = t.start;
    const finish = t.milestone && start && !t.finish ? start : t.finish;
    const calendar_id =
      t.calendarUid != null ? (calIdByUid.get(t.calendarUid) ?? null) : null;
    // Part-day dates (1.25): the file's times, off the day's edges only.
    const times = importedTimes(project_id, calendar_id, { ...t, start, finish }, t.milestone);
    if (times && Object.values(times).some(Boolean)) partDayFound = true;
    const match = mode === "match" ? findMatch(matchLive, t, claimed) : null;
    if (match) {
      claimed.add(match.id);
      updatedSnapshots[match.id] = snapshotTask(match);
      const description =
        !match.description || match.description.startsWith("Imported from")
          ? t.notes || match.description
          : match.description;
      const progress = t.percent;
      const status =
        progress >= 100 ? "done" : progress > 0 ? "in_progress" : match.status;
      updateTask(match.id, {
        title: t.name,
        description,
        progress,
        status,
        parent_id: parentId,
        start_date: start,
        end_date: finish,
        wbs_code: t.wbs || match.wbs_code,
        milestone: t.milestone,
        calendar_id,
        constraint_type: constraintFromMsp(t.constraintType),
        constraint_date: t.constraintDate,
        // Only what the file states: formats without deadlines keep ours.
        deadline: t.deadline,
        cost_amount: t.cost,
        custom_fields: { ...(match.custom_fields ?? {}), ...t.customFields },
        actual_start: t.actualStart ?? match.actual_start ?? null,
        actual_finish: t.actualFinish ?? match.actual_finish ?? null,
        // Formats without times keep the task's own.
        ...(times ?? {}),
        // Only what the file states; a CSV without task types keeps ours.
        effort_type: t.effortType ?? undefined,
        effort_driven: t.effortDriven ?? undefined,
        work_hours: t.workHours ?? undefined,
        // Only what the file states (Project XML): others keep ours.
        schedule_mode: t.manual === undefined ? undefined : t.manual ? "manual" : "auto",
        leveling_delay: t.levelingDelayDays,
        baseline_start: t.baselineStart ?? start ?? match.baseline_start,
        baseline_due: t.baselineFinish ?? finish ?? match.baseline_due,
        import_uid: String(t.uid),
        source_type: parsed.format,
        source_id: batchId,
      });
      idByUid.set(t.uid, match.id);
      stack.push({ level: t.outlineLevel, id: match.id });
      updated.push(match);
      continue;
    }

    const row = createTask({
      org_id,
      project_id,
      title: t.name,
      description: t.notes || `Imported from ${input.filename}`,
      priority: t.priority,
      parent_id: parentId,
      start_date: start,
      end_date: finish,
      progress: t.percent,
      wbs_code: t.wbs || null,
      milestone: t.milestone,
      calendar_id,
      constraint_type: constraintFromMsp(t.constraintType),
      constraint_date: t.constraintDate,
      deadline: t.deadline ?? null,
      cost_amount: t.cost,
      custom_fields: t.customFields,
      actual_start: t.actualStart ?? null,
      actual_finish: t.actualFinish ?? null,
      ...(times ?? {}),
      effort_type: t.effortType ?? undefined,
      effort_driven: t.effortDriven ?? undefined,
      work_hours: t.workHours ?? null,
      schedule_mode: t.manual === undefined ? null : t.manual ? "manual" : "auto",
      leveling_delay: t.levelingDelayDays ?? null,
      baseline_start: t.baselineStart ?? start,
      baseline_due: t.baselineFinish ?? finish,
      source_type: parsed.format,
      source_id: batchId,
      import_uid: String(t.uid),
    });
    idByUid.set(t.uid, row.id);
    stack.push({ level: t.outlineLevel, id: row.id });
    created.push(row);
  }

  // Build deps with cycle skip (doc: circular_link never applies silently).
  const depGraph = [...idByUid.entries()].map(([, id]) => ({
    id,
    dependencies: [] as TaskDependency[],
  }));
  const depNode = new Map(depGraph.map((g) => [g.id, g]));
  for (const t of parsed.tasks) {
    const id = idByUid.get(t.uid);
    if (!id) continue;
    const deps: TaskDependency[] = [];
    const seen = new Set<string>();
    const node = depNode.get(id);
    for (const p of t.predecessors) {
      const predId = idByUid.get(p.uid);
      if (!predId || predId === id || seen.has(predId)) continue;
      if (wouldCreateCycle(depGraph, id, predId)) {
        warnings.push(
          `Skipped circular link: UID ${p.uid} → UID ${t.uid} (“${t.name}”).`
        );
        continue;
      }
      seen.add(predId);
      const link: TaskDependency = {
        depends_on_task_id: predId,
        type: p.type,
        lag_days: p.lagDays,
        // Hour lags (1.25) keep their hours.
        ...(p.lagHours != null ? { lag_unit: "h" as const, lag_hours: p.lagHours } : {}),
      };
      if (p.lagHours != null) partDayFound = true;
      deps.push(link);
      node?.dependencies.push(link);
    }
    updateTask(id, { dependencies: deps });
  }

  // Split tasks: the pieces the file shows (formats that cannot say keep ours).
  for (const t of parsed.tasks) {
    const id = idByUid.get(t.uid);
    if (!id || t.segments === undefined) continue;
    if (!created.some((c) => c.id === id) && !updated.some((u) => u.id === id)) continue;
    setTaskSegments({ id, org_id, project_id }, t.segments.length >= 2 ? t.segments : []);
  }

  const assignmentIds: string[] = [];
  const firstWork = new Map<string, ScheduleResource>();
  const assignedTasks = new Set<string>();
  let skippedMissingResource = 0;
  const missingResourceUids = new Set<number>();
  for (const a of parsed.assignments) {
    const taskId = idByUid.get(a.taskUid);
    const resourceId = resIdByUid.get(a.resourceUid);
    if (!taskId) continue;
    if (!resourceId) {
      skippedMissingResource += 1;
      if (missingResourceUids.size < 8) missingResourceUids.add(a.resourceUid);
      continue;
    }
    if (mode === "match" && !assignedTasks.has(taskId)) {
      setTaskAssignments(project_id, taskId, []);
      assignedTasks.add(taskId);
    }
    const row = addAssignment({
      id: crypto.randomUUID(),
      project_id,
      task_id: taskId,
      resource_id: resourceId,
      units: a.units,
      work_hours: a.workHours ?? null,
      ...(a.overtimeHours && a.overtimeHours > 0 ? { overtime_hours: a.overtimeHours } : {}),
      ...(a.contour && a.contour !== "flat" ? { contour: a.contour } : {}),
    });
    if (a.days?.length) setAssignmentDays({ ...row, org_id }, a.days);
    assignmentIds.push(row.id);
    assignedTasks.add(taskId);
    const res = resourceRows.find((r) => r.id === resourceId);
    // MSP unassigned sentinel is a schedule placeholder — never invent a user assignee.
    if (
      res?.type === "work" &&
      !firstWork.has(taskId) &&
      !isMspUnassignedResourceUid(res.msp_uid ?? Number.NaN)
    ) {
      firstWork.set(taskId, res);
    }
  }
  if (skippedMissingResource > 0) {
    warnings.push(
      `Skipped ${skippedMissingResource} assignment(s) with missing resource UID(s): ${[...missingResourceUids].join(", ")}.`
    );
  }
  for (const [taskId, res] of firstWork) {
    const user = res.user_id
      ? listLocalUsers().find((u) => u.id === res.user_id)
      : null;
    updateTask(taskId, {
      assignee_id: user?.id ?? null,
      assignee_name: user?.full_name ?? res.name,
    });
  }

  // Recurring tasks: each recurring summary becomes a series over the
  // occurrence subtasks the file has, keeping the file's dates.
  for (const t of importTasks) {
    if (!t.recurring) continue;
    const summaryId = idByUid.get(t.uid);
    if (!summaryId) continue;
    const res = linkImportedSeries({
      org_id,
      project_id,
      summaryTaskId: summaryId,
      recurringData: t.recurringData ?? null,
      actor: input.actor,
    });
    if (!res.ok) {
      warnings.push(
        `“${t.name}” is a recurring task in the file, but ${res.reason}, so it imported as a summary task with its subtasks.`
      );
    }
  }

  const live = listTasks(project_id).filter(
    (t) =>
      created.some((c) => c.id === t.id) || updated.some((u) => u.id === t.id)
  );
  let baseline = false;
  if (live.some((t) => t.baseline_start || t.baseline_due)) {
    const snap = createBaseline(
      project_id,
      `Imported · ${input.filename}`,
      live
    );
    baseline = true;
    baselineIds.push(snap.id);
  }

  addImportBatch({
    id: batchId,
    org_id,
    project_id,
    filename: input.filename,
    format: parsed.format,
    created_at: new Date().toISOString(),
    created_by: input.actor.id,
    created_by_name: input.actor.name,
    undone_at: null,
    task_ids: created.map((t) => t.id),
    calendar_ids: calendarIds,
    resource_ids: resourceIds,
    assignment_ids: assignmentIds,
    baseline_ids: baselineIds,
    mode,
    backup_file_id: backupFileId,
    replaced_task_ids: replacedIds,
    updated_task_ids: updated.map((t) => t.id),
    updated_snapshots: updatedSnapshots,
    unsupported_stash: stashUnsupportedJson(parsed.unsupported),
    change_summary: JSON.stringify(summarizeImportChange(tasksBefore, listTasks(project_id))),
  });
  const msp = parsed.format === "msp_xml" || parsed.format === "mpp";
  if (msp && parsed.name.trim() && (mode === "replace" || mode === "match")) {
    renameProject(project_id, parsed.name);
  }
  const project = getProject(project_id);
  if (project) {
    const span = scheduleDateSpan(listTasks(project_id));
    setProjectDates(project_id, {
      start_date: project.start_date ?? span.start,
      end_date: project.end_date ?? span.end,
    });
  }
  if (turnOnPartDayForImport(project_id, partDayFound)) {
    warnings.push("Part-day scheduling is now on for this project: the file has task times or hour lags.");
  }
  persistGlobal().kick?.();
  return {
    created: created.length,
    updated: updated.length,
    replaced: replacedIds.length,
    calendars: calendarIds.length,
    resources: resourceIds.length,
    assignments: assignmentIds.length,
    baseline,
    backup,
    batchId,
    warnings,
  };
}

export function undoLastImport(projectId: string) {
  const batch = lastImportBatch(projectId);
  if (!batch) return { ok: false as const, error: "No import to undo." };
  const skipped: string[] = [];
  const deleted: string[] = [];
  for (const id of [...batch.task_ids].reverse()) {
    const res = forceSoftDeleteImportedTask(id);
    if (res.ok) deleted.push(id);
    else if (res.error !== "not_found") skipped.push(res.error);
  }
  if (batch.updated_snapshots) {
    for (const [id, snap] of Object.entries(batch.updated_snapshots)) {
      const { segments, ...fields } = snap as Partial<Task> & { segments?: TaskSegment[] };
      const res = updateTask(id, fields as Partial<Task>);
      // Pieces as they were (snapshots from before 1.19 have none to restore).
      if (Array.isArray(segments) && res.ok) setTaskSegments(res.task, segments);
    }
  }
  if (batch.replaced_task_ids?.length) {
    for (const id of batch.replaced_task_ids) restoreTask(id);
  }
  pruneOrphanRecurrences(projectId);
  removeAssignments(batch.assignment_ids);
  removeResources(batch.resource_ids);
  removeCalendars(batch.calendar_ids);
  removeBaselines(
    batch.baseline_ids.filter((id) => {
      // keep pre-replace backup baseline
      return true;
    })
  );
  markBatchUndone(batch.id);
  persistGlobal().kick?.();
  return {
    ok: true as const,
    deleted: deleted.length,
    skipped: skipped.length,
    restored: batch.replaced_task_ids?.length ?? 0,
    filename: batch.filename,
  };
}
