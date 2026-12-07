import { parseAvailability } from "@/lib/schedule/availability";
import { snapshotForChange, summarizeImportChange } from "@/modules/schedule/import/change-summary";
import { importCheckLine, reviewImport, scheduleBeforeImport } from "@/modules/schedule/quality/import-review";
/**
 * Selective match-mode apply: accept all / reject all / accept selected change IDs.
 * Write path: zod validate → (permission in actions) → write → audit event → flushPersistence in actions.
 */

import { z } from "zod";

import { listLocalUsers } from "@/lib/auth/local-users";
import { persistGlobal } from "@/lib/persistence/state";
import { scheduleDateSpan } from "@/lib/schedule/progress";
import {
  getProject,
  renameProject,
  setProjectDates,
} from "@/modules/projects/store";
import { createImportBaselines } from "@/modules/schedule/import/file-baselines";
import { constraintFromMsp } from "@/modules/schedule/constraints";
import { ensureElapsedCalendar } from "@/modules/schedule/elapsed-calendar";
import {
  createTaskMatcher,
  matchOptionsFor,
  resolveProgressFrom,
  stampImportUpdate,
  withoutProgress,
  type ApplyResult,
  type ImportUpdateInput,
} from "@/modules/schedule/import/apply";
import {
  changeIdFor,
  diffScheduleImport,
  type ScheduleDiffChange,
  type ScheduleImportDiff,
} from "@/modules/schedule/import/diff";
import { canApplyRemoval } from "@/modules/schedule/import/protection";
import { isMspUnassignedResourceUid } from "@/modules/schedule/import/msp-xml";
import { stashUnsupportedJson } from "@/modules/schedule/import/unsupported-stash";
import {
  addAssignment,
  addCalendar,
  addImportBatch,
  addResource,
  seedOtherRateTables,
  seedResourceRates,
  listCalendars,
  listResources,
  setAssignmentDays,
  setTaskAssignments,
  updateCalendar,
  type ScheduleCalendar,
  type ScheduleResource,
} from "@/modules/schedule/import/store";
import type { CanonicalSchedule } from "@/modules/schedule/import/types";
import { listTaskSegments, setTaskSegments } from "@/modules/schedule/segments-store";
import { outlineCodesFromLevels } from "@/modules/tasks/wbs";
import {
  createTask,
  forceSoftDeleteImportedTask,
  listTasks,
  updateTask,
  type Task,
  type TaskDependency,
} from "@/modules/tasks/store";
import { importedTimes, turnOnPartDayForImport } from "@/modules/schedule/part-day-server";
import { linkImportedSeries } from "@/modules/schedule/recurrence-store";
import { adoptImportedFields, fieldsAddedNote } from "@/modules/custom-fields/import";

export const DIFF_SELECTION_MODES = [
  "accept_all",
  "reject_all",
  "accept_selected",
] as const;
export type DiffSelectionMode = (typeof DIFF_SELECTION_MODES)[number];

export const scheduleDiffSelectionSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("accept_all"),
    confirmRemovals: z.boolean().optional(),
  }),
  z.object({
    mode: z.literal("reject_all"),
  }),
  z.object({
    mode: z.literal("accept_selected"),
    changeIds: z.array(z.string().min(1)).min(1),
    confirmRemovals: z.boolean().optional(),
  }),
]);

export type ScheduleDiffSelection = z.infer<typeof scheduleDiffSelectionSchema>;

export type SelectiveApplyResult = ApplyResult & {
  skipped: number;
  removed: number;
  rejected: boolean;
  appliedChangeIds: string[];
  skippedChangeIds: string[];
  warnings: string[];
};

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
    elapsed_duration: t.elapsed_duration ?? null,
    constraint_type: t.constraint_type ?? null,
    constraint_date: t.constraint_date ?? null,
    deadline: t.deadline ?? null,
    schedule_mode: t.schedule_mode ?? null,
    leveling_delay: t.leveling_delay ?? null,
    cost_amount: t.cost_amount ?? null,
    custom_fields: t.custom_fields ?? {},
    dependencies: t.dependencies ?? [],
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

function emptyResult(extra?: Partial<SelectiveApplyResult>): SelectiveApplyResult {
  return {
    created: 0,
    updated: 0,
    replaced: 0,
    calendars: 0,
    resources: 0,
    assignments: 0,
    baseline: false,
    backup: false,
    batchId: "",
    warnings: [],
    skipped: 0,
    removed: 0,
    rejected: false,
    appliedChangeIds: [],
    skippedChangeIds: [],
    ...extra,
  };
}

function selectedSet(
  selection: ScheduleDiffSelection,
  diff: ScheduleImportDiff
): Set<string> | "all" | "none" {
  if (selection.mode === "reject_all") return "none";
  if (selection.mode === "accept_all") return "all";
  return new Set(selection.changeIds);
}

function isSelected(
  change: ScheduleDiffChange,
  sel: Set<string> | "all" | "none"
): boolean {
  if (sel === "none") return false;
  if (sel === "all") return true;
  return sel.has(change.id);
}

function upsertCalendarsAndResources(input: {
  org_id: string;
  project_id: string;
  parsed: CanonicalSchedule;
}): {
  calIdByUid: Map<number, string>;
  resIdByUid: Map<number, string>;
  resourceRows: ScheduleResource[];
  calendarIds: string[];
  resourceIds: string[];
} {
  const { parsed, project_id, org_id } = input;
  const calIdByUid = new Map<number, string>();
  const calendarIds: string[] = [];
  const existingCals = listCalendars(project_id);
  for (const c of parsed.calendars) {
    const hit =
      existingCals.find((x) => x.msp_uid === c.uid) ??
      existingCals.find((x) => x.name.toLowerCase() === c.name.toLowerCase());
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

  const resIdByUid = new Map<number, string>();
  const resourceIds: string[] = [];
  const resourceRows: ScheduleResource[] = [];
  const existingRes = listResources(project_id);
  for (const r of parsed.resources) {
    const user = listLocalUsers().find(
      (u) =>
        u.org_id === org_id &&
        u.full_name.toLowerCase() === r.name.trim().toLowerCase()
    );
    const hit =
      existingRes.find((x) => x.msp_uid === r.uid) ??
      existingRes.find((x) => x.name.toLowerCase() === r.name.toLowerCase());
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
      ...(r.type === "work" && r.availability?.length ? { availability: parseAvailability(r.availability) } : {}),
    };
    addResource(row);
    if (r.type !== "cost") seedOtherRateTables({ ...row, org_id }, r.otherRates);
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

  return { calIdByUid, resIdByUid, resourceRows, calendarIds, resourceIds };
}

/**
 * Apply a subset (or all) of match-mode diff changes.
 * Does not flush persistence or check permissions — callers (server actions) do.
 */
export function applyScheduleDiffSelection(input: {
  org_id: string;
  project_id: string;
  filename: string;
  actor: { id: string; name: string };
  parsed: CanonicalSchedule;
  selection: ScheduleDiffSelection;
  assignOutlineNumbers?: boolean;
  /** Optional precomputed diff; recomputed when omitted. */
  diff?: ScheduleImportDiff;
  /** SHA-256 of the uploaded file, kept on the batch (1.27.0). */
  fileSha256?: string | null;
  /** Progress owner, data date and update number (1.49.0). */
  update?: ImportUpdateInput;
}): SelectiveApplyResult {
  const parsedSelection = scheduleDiffSelectionSchema.safeParse(input.selection);
  if (!parsedSelection.success) {
    throw new Error(
      parsedSelection.error.issues[0]?.message ?? "Invalid diff selection."
    );
  }
  const selection = parsedSelection.data;
  const tasksBefore = snapshotForChange(listTasks(input.project_id));
  const confirmRemovals =
    selection.mode === "reject_all"
      ? false
      : Boolean(selection.confirmRemovals);

  const progressFrom = resolveProgressFrom(input.project_id, input.update?.progressFrom);
  const diff =
    input.diff ??
    diffScheduleImport({
      projectId: input.project_id,
      parsed: input.parsed,
      assignOutlineNumbers: input.assignOutlineNumbers,
      progressFrom,
    });

  const sel = selectedSet(selection, diff);
  if (sel === "none") {
    return emptyResult({ rejected: true, batchId: "" });
  }
  const scheduleBefore = scheduleBeforeImport(input.project_id);

  // Custom task fields in the file (1.22): add or match them, re-key values.
  const adopted = adoptImportedFields(input.parsed);
  input = { ...input, parsed: adopted.parsed };
  const warnings: string[] = [...input.parsed.warnings, ...fieldsAddedNote(adopted.created)];
  const appliedChangeIds: string[] = [];
  const skippedChangeIds: string[] = [];

  // "Accept all" leaves tasks made in this app alone (1.49.0): removing one
  // takes ticking it.
  const toApply = diff.changes.filter(
    (c) => isSelected(c, sel) && !(sel === "all" && c.kind === "removed" && c.appCreated)
  );
  const skippedUnselected = diff.changes.filter(
    (c) =>
      c.kind !== "unchanged" &&
      !isSelected(c, sel) &&
      selection.mode === "accept_selected"
  );
  for (const c of skippedUnselected) skippedChangeIds.push(c.id);

  const applyAdds = toApply.filter((c) => c.kind === "added");
  const applyMods = toApply.filter((c) => c.kind === "modified");
  const applyRemovals = toApply.filter((c) => c.kind === "removed");

  // Hard-skip protected schedule updates
  const mods: ScheduleDiffChange[] = [];
  for (const c of applyMods) {
    if (c.skipScheduleUpdate) {
      skippedChangeIds.push(c.id);
      warnings.push(
        `Skipped update for ${c.name} (${c.protection.join(", ") || "protected"}).`
      );
      continue;
    }
    // notes-only change against rich live text: still apply other fields; notes preserved in write
    mods.push(c);
  }

  const batchId = crypto.randomUUID();
  const { calIdByUid, resIdByUid, resourceRows, calendarIds, resourceIds } =
    upsertCalendarsAndResources({
      org_id: input.org_id,
      project_id: input.project_id,
      parsed: input.parsed,
    });

  const matchLive = listTasks(input.project_id);
  const claimed = new Set<string>();
  const idByUid = new Map<number, string>();
  // Seed uid map from all live matches so deps resolve for selective subsets.
  const seedTasks = input.parsed.tasks.map((t) => ({ ...t }));
  if (input.assignOutlineNumbers) {
    const codes = outlineCodesFromLevels(seedTasks);
    seedTasks.forEach((t, i) => {
      if (!t.wbs.trim()) t.wbs = codes[i] ?? t.wbs;
    });
  }
  const matcher = createTaskMatcher(matchLive, matchOptionsFor(input.parsed));
  for (const t of seedTasks) {
    const match = matcher.match(t, claimed)?.task;
    if (match) {
      claimed.add(match.id);
      idByUid.set(t.uid, match.id);
    }
  }

  const created: Task[] = [];
  const updated: Task[] = [];
  const updatedSnapshots: Record<string, Record<string, unknown>> = {};
  const stack: { level: number; id: string }[] = [];
  const selectedAddUids = new Set(
    applyAdds.map((c) => c.importUid).filter((u): u is number => u != null)
  );
  const selectedModIds = new Set(
    mods.map((c) => c.liveTaskId).filter((id): id is string => Boolean(id))
  );

  const importTasks = seedTasks;
  /** The file has task times or hour lags (1.25): Part-day scheduling goes on. */
  let partDayFound = false;
  let elapsedCalId: string | undefined;
  for (const t of importTasks) {
    while (stack.length && stack[stack.length - 1]!.level >= t.outlineLevel)
      stack.pop();
    const parentId = stack.length ? stack[stack.length - 1]!.id : null;
    const start = t.start;
    const finish = t.milestone && start && !t.finish ? start : t.finish;
    // An elapsed duration (1.36) runs on the project's Elapsed calendar.
    const calendar_id = t.elapsedDuration
      ? (elapsedCalId ??= ensureElapsedCalendar(input.project_id, input.org_id).id)
      : t.calendarUid != null
        ? (calIdByUid.get(t.calendarUid) ?? null)
        : null;
    // Part-day dates (1.25): the file's times, off the day's edges only.
    const times = importedTimes(input.project_id, calendar_id, { ...t, start, finish }, t.milestone);
    if (times && Object.values(times).some(Boolean)) partDayFound = true;

    const existingId = idByUid.get(t.uid);
    if (existingId && selectedModIds.has(existingId)) {
      const match = matchLive.find((x) => x.id === existingId)!;
      updatedSnapshots[match.id] = snapshotTask(match);
      const description =
        !match.description || match.description.startsWith("Imported from")
          ? t.notes || match.description
          : match.description;
      const progress = t.percent;
      const status =
        progress >= 100 ? "done" : progress > 0 ? "in_progress" : match.status;
      const patch: Partial<Task> = {
        title: t.name,
        description,
        progress,
        status,
        parent_id: parentId ?? match.parent_id,
        start_date: start,
        end_date: finish,
        wbs_code: t.wbs || match.wbs_code,
        milestone: t.milestone,
        calendar_id,
        elapsed_duration: t.elapsedDuration ? true : null,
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
        // Only what the file states (Project XML): others keep ours.
        ...(t.levelPriority !== undefined ? { level_priority: t.levelPriority } : {}),
        ...(t.inactive !== undefined ? { inactive: t.inactive } : {}),
        baseline_start: t.baselineStart ?? start ?? match.baseline_start,
        baseline_due: t.baselineFinish ?? finish ?? match.baseline_due,
        import_uid: String(t.uid),
        source_type: input.parsed.format,
        source_id: batchId,
      };
      // Progress kept here (site updates, 1.49.0): the file's is not taken.
      updateTask(match.id, progressFrom === "app" ? withoutProgress(patch) : patch);
      stack.push({ level: t.outlineLevel, id: match.id });
      updated.push(match);
      const changeId = changeIdFor("modified", {
        liveTaskId: match.id,
        uid: t.uid,
      });
      appliedChangeIds.push(changeId);
      continue;
    }

    if (existingId) {
      // Matched but not selected for update — keep for hierarchy / deps.
      stack.push({ level: t.outlineLevel, id: existingId });
      continue;
    }

    if (!selectedAddUids.has(t.uid)) {
      continue;
    }

    const row = createTask({
      org_id: input.org_id,
      project_id: input.project_id,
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
      ...(t.elapsedDuration ? { elapsed_duration: true } : {}),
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
      level_priority: t.levelPriority ?? null,
      inactive: t.inactive ?? null,
      baseline_start: t.baselineStart ?? start,
      baseline_due: t.baselineFinish ?? finish,
      source_type: input.parsed.format,
      source_id: batchId,
      import_uid: String(t.uid),
    });
    idByUid.set(t.uid, row.id);
    stack.push({ level: t.outlineLevel, id: row.id });
    created.push(row);
    appliedChangeIds.push(changeIdFor("added", { uid: t.uid }));
  }

  // Recurring summaries added or updated here: a series over their subtasks.
  const touchedIds = new Set([...created.map((t) => t.id), ...updated.map((t) => t.id)]);
  for (const t of input.parsed.tasks) {
    const summaryId = t.recurring ? idByUid.get(t.uid) : undefined;
    if (!summaryId || !touchedIds.has(summaryId)) continue;
    const res = linkImportedSeries({
      org_id: input.org_id,
      project_id: input.project_id,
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

  // Dependencies for created + updated only
  const touchDepIds = new Set([
    ...created.map((t) => t.id),
    ...updated.map((t) => t.id),
  ]);
  for (const t of input.parsed.tasks) {
    const id = idByUid.get(t.uid);
    if (!id || !touchDepIds.has(id)) continue;
    const deps: TaskDependency[] = [];
    const seen = new Set<string>();
    for (const p of t.predecessors) {
      const predId = idByUid.get(p.uid);
      if (!predId || predId === id || seen.has(predId)) continue;
      seen.add(predId);
      deps.push({
        depends_on_task_id: predId,
        type: p.type,
        lag_days: p.lagDays,
        // Hour lags (1.25) keep their hours; elapsed lags (1.36) their clock hours.
        ...(p.lagHours != null ? { lag_unit: p.lagElapsed ?? ("h" as const), lag_hours: p.lagHours } : {}),
      });
      if (p.lagHours != null && !p.lagElapsed) partDayFound = true;
    }
    updateTask(id, { dependencies: deps });
  }

  // Split tasks: the pieces the file shows (formats that cannot say keep ours).
  for (const t of input.parsed.tasks) {
    const id = idByUid.get(t.uid);
    if (!id || !touchDepIds.has(id) || t.segments === undefined) continue;
    setTaskSegments(
      { id, org_id: input.org_id, project_id: input.project_id },
      t.segments.length >= 2 ? t.segments : []
    );
  }

  // Assignments for touched tasks
  const assignmentIds: string[] = [];
  const firstWork = new Map<string, ScheduleResource>();
  const assignedTasks = new Set<string>();
  for (const a of input.parsed.assignments) {
    const taskId = idByUid.get(a.taskUid);
    const resourceId = resIdByUid.get(a.resourceUid);
    if (!taskId || !resourceId || !touchDepIds.has(taskId)) continue;
    if (!assignedTasks.has(taskId)) {
      setTaskAssignments(input.project_id, taskId, []);
      assignedTasks.add(taskId);
    }
    const row = addAssignment({
      id: crypto.randomUUID(),
      project_id: input.project_id,
      task_id: taskId,
      resource_id: resourceId,
      units: a.units,
      work_hours: a.workHours ?? null,
      ...(a.overtimeHours && a.overtimeHours > 0 ? { overtime_hours: a.overtimeHours } : {}),
      ...(a.contour && a.contour !== "flat" ? { contour: a.contour } : {}),
      ...(a.rateTable ? { rate_table: a.rateTable } : {}),
    });
    if (a.days?.length) setAssignmentDays({ ...row, org_id: input.org_id }, a.days);
    assignmentIds.push(row.id);
    const res = resourceRows.find((r) => r.id === resourceId);
    if (
      res?.type === "work" &&
      !firstWork.has(taskId) &&
      !isMspUnassignedResourceUid(res.msp_uid ?? Number.NaN)
    ) {
      firstWork.set(taskId, res);
    }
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

  // Removals
  let removed = 0;
  const replacedIds: string[] = [];
  for (const c of applyRemovals) {
    if (!c.liveTaskId) {
      skippedChangeIds.push(c.id);
      continue;
    }
    const task = listTasks(input.project_id).find((t) => t.id === c.liveTaskId);
    if (!task) {
      skippedChangeIds.push(c.id);
      continue;
    }
    const gate = canApplyRemoval(
      {
        reasons: c.protection,
        skipScheduleUpdate: c.skipScheduleUpdate,
        blockRemoval: c.blockRemoval,
        confirmRemoval: c.confirmRemoval,
      },
      confirmRemovals
    );
    if (!gate.ok) {
      skippedChangeIds.push(c.id);
      warnings.push(`${c.name}: ${gate.reason}`);
      continue;
    }
    const res = forceSoftDeleteImportedTask(c.liveTaskId);
    if (res.ok) {
      removed += 1;
      replacedIds.push(c.liveTaskId);
      appliedChangeIds.push(c.id);
    } else {
      skippedChangeIds.push(c.id);
      warnings.push(`Could not remove ${c.name}: ${res.error}`);
    }
  }

  const liveTouched = listTasks(input.project_id).filter(
    (t) =>
      created.some((c) => c.id === t.id) || updated.some((u) => u.id === t.id)
  );
  let baseline = false;
  const baselineIds: string[] = [];
  if (liveTouched.some((t) => t.baseline_start || t.baseline_due)) {
    // Project's Baseline 1–10 too (1.38), and each task's duration, work and cost.
    baselineIds.push(
      ...createImportBaselines({
        projectId: input.project_id,
        filename: input.filename,
        parsed: input.parsed,
        idByUid,
        live: liveTouched,
      })
    );
    baseline = true;
  }

  const stamp = stampImportUpdate({
    projectId: input.project_id,
    mode: "match",
    parsed: input.parsed,
    update: input.update,
    progressFrom,
  });
  const review = reviewImport(input.project_id, scheduleBefore, stamp.data_date);
  addImportBatch({
    id: batchId,
    org_id: input.org_id,
    project_id: input.project_id,
    filename: input.filename,
    format: input.parsed.format,
    created_at: new Date().toISOString(),
    created_by: input.actor.id,
    created_by_name: input.actor.name,
    undone_at: null,
    task_ids: created.map((t) => t.id),
    calendar_ids: calendarIds,
    resource_ids: resourceIds,
    assignment_ids: assignmentIds,
    baseline_ids: baselineIds,
    mode: "match",
    backup_file_id: null,
    replaced_task_ids: replacedIds,
    updated_task_ids: updated.map((t) => t.id),
    updated_snapshots: updatedSnapshots,
    unsupported_stash: stashUnsupportedJson(input.parsed.unsupported),
    change_summary: JSON.stringify(
      summarizeImportChange(tasksBefore, listTasks(input.project_id))
    ),
    update_review: review ? JSON.stringify(review) : null,
    file_sha256: input.fileSha256 ?? null,
    ...stamp,
  });

  const msp =
    input.parsed.format === "msp_xml" || input.parsed.format === "mpp";
  if (msp && input.parsed.name.trim() && (created.length || updated.length)) {
    renameProject(input.project_id, input.parsed.name);
  }
  const project = getProject(input.project_id);
  if (project) {
    const span = scheduleDateSpan(listTasks(input.project_id));
    setProjectDates(input.project_id, {
      start_date: project.start_date ?? span.start,
      end_date: project.end_date ?? span.end,
    });
  }
  if (turnOnPartDayForImport(input.project_id, partDayFound)) {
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
    backup: false,
    batchId,
    warnings,
    skipped: skippedChangeIds.length,
    removed,
    rejected: false,
    appliedChangeIds,
    skippedChangeIds,
    checks: importCheckLine(review),
  };
}
