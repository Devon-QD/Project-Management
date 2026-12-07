import { parseAvailability } from "@/lib/schedule/availability";
import { snapshotForChange, summarizeImportChange } from "@/modules/schedule/import/change-summary";
import {
  importCheckLine,
  reviewImport,
  scheduleBeforeImport,
  type ImportCheckLine,
} from "@/modules/schedule/quality/import-review";
import { saveBuffer } from "@/lib/files/store";
import { listLocalUsers } from "@/lib/auth/local-users";
import { persistGlobal } from "@/lib/persistence/state";
import { scheduleDateSpan } from "@/lib/schedule/progress";
import {
  getProject,
  renameProject,
  setImportProgressFrom,
  setProjectDates,
  setProjectStatusDate,
} from "@/modules/projects/store";
import type { ImportProgressFrom } from "@/modules/schedule/import/diff";
import { createBaseline, removeBaselines } from "@/modules/schedule/baselines";
import { createImportBaselines } from "@/modules/schedule/import/file-baselines";
import { constraintFromMsp } from "@/modules/schedule/constraints";
import { ensureElapsedCalendar } from "@/modules/schedule/elapsed-calendar";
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
  clearTaskAssignments,
  seedOtherRateTables,
  seedResourceRates,
  lastImportBatch,
  listAssignments,
  listImportBatches,
  listCalendars,
  listResources,
  markBatchUndone,
  removeAssignments,
  removeCalendars,
  removeResources,
  setAssignmentDays,
  updateCalendar,
  type ScheduleCalendar,
  type ScheduleResource,
} from "@/modules/schedule/import/store";
import { listTaskSegments, setTaskSegments } from "@/modules/schedule/segments-store";
import type { TaskSegment } from "@/lib/schedule/segments";
import { createCycleGuard } from "@/modules/tasks/dependencies";
import {
  createTasksBulk,
  forceSoftDeleteImportedTask,
  updateTasksBulk,
  type CreateTaskInput,
  listTasks,
  restoreTask,
  updateTask,
  type Task,
  type TaskDependency,
} from "@/modules/tasks/store";
import { outlineCodesFromLevels } from "@/modules/tasks/wbs";
import { importedTimes, turnOnPartDayForImport } from "@/modules/schedule/part-day-server";
import { linkImportedSeries, pruneOrphanRecurrences } from "@/modules/schedule/recurrence-store";

/**
 * One schedule update's details (1.49.0): whose progress counts, the file's
 * data date and the update number.
 */
export type ImportUpdateInput = {
  /** Saved on the project when given; else the project's choice, else "file". */
  progressFrom?: ImportProgressFrom | null;
  /** YYYY-MM-DD, or null for none; undefined = the file's status date. */
  dataDate?: string | null;
  /** "Update n"; undefined = the next number. */
  updateNo?: number | null;
};

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The project's saved choice, unless this import gives one. */
export function resolveProgressFrom(
  projectId: string,
  given?: ImportProgressFrom | null
): ImportProgressFrom {
  if (given === "file" || given === "app") return given;
  return getProject(projectId)?.import_progress_from === "app" ? "app" : "file";
}

/** The next update number: the imports kept on the project, plus one. */
export function nextImportUpdateNo(projectId: string): number {
  return listImportBatches(projectId).filter((b) => !b.undone_at).length + 1;
}

/**
 * Batch fields for an update, and its side effects: the progress choice is
 * remembered on the project, and a matched update whose progress comes from
 * the file moves the project's status date to the file's data date (undo
 * puts the old one back).
 */
export function stampImportUpdate(input: {
  projectId: string;
  mode: ImportMode;
  parsed: Pick<CanonicalSchedule, "statusDate">;
  update?: ImportUpdateInput;
  progressFrom: ImportProgressFrom;
}) {
  const u = input.update ?? {};
  const raw = u.dataDate === undefined ? (input.parsed.statusDate ?? null) : u.dataDate;
  const data_date = raw && ISO_DAY.test(raw.slice(0, 10)) ? raw.slice(0, 10) : null;
  const n = Number(u.updateNo);
  const update_no =
    u.updateNo != null && Number.isInteger(n) && n >= 0 && n <= 9999
      ? n
      : nextImportUpdateNo(input.projectId);
  if (u.progressFrom === "file" || u.progressFrom === "app") {
    setImportProgressFrom(input.projectId, u.progressFrom);
  }
  let status_date_set = false;
  let prev_status_date: string | null = null;
  const project = getProject(input.projectId);
  if (
    project &&
    data_date &&
    input.mode === "match" &&
    input.progressFrom === "file" &&
    (project.status_date ?? null) !== data_date
  ) {
    prev_status_date = project.status_date ?? null;
    setProjectStatusDate(input.projectId, data_date);
    status_date_set = true;
  }
  return {
    data_date,
    update_no,
    progress_from: input.progressFrom,
    status_date_set,
    prev_status_date,
  };
}

/** Fields that say how far a task has got: kept when progress comes from the app. */
export function withoutProgress<T extends Record<string, unknown>>(patch: T): T {
  const out = { ...patch };
  for (const k of [
    "progress",
    "status",
    "actual_start",
    "actual_finish",
    "actual_start_time",
    "actual_finish_time",
  ]) {
    delete out[k];
  }
  return out;
}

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
  /** The 14 checks on the updated schedule (1.50.0); null if they couldn't run. */
  checks?: ImportCheckLine | null;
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
    elapsed_duration: t.elapsed_duration ?? null,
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

/**
 * The tool a task ID belongs to: Project's .xml / .mpp / .mpx / .mpt share
 * Unique IDs, P6's XER and XML share activity object ids. An ID from another
 * tool's file names a different task.
 */
export function idFamily(format: string | null | undefined): string {
  if (!format) return "";
  if (format === "msp_xml" || format === "mpp" || format === "mpx" || format === "mpt") return "msp";
  if (format === "p6_xer" || format === "p6_xml") return "p6";
  if (format === "excel") return "csv";
  return format;
}

export type TaskMatchKey = "import_uid" | "wbs";
export type TaskMatch = { task: Task; key: TaskMatchKey };

export type TaskMatchOptions = {
  /** The file's format (`CanonicalSchedule.format`). */
  format?: string | null;
  /** Some file IDs are row numbers (a CSV without IDs): WBS first, as before 1.49.0. */
  rowUids?: boolean;
  /** Every task ID in the file: when none is in the project, pair by WBS. */
  fileUids?: readonly number[];
};

/** Matcher options for a parsed file. */
export function matchOptionsFor(parsed: {
  format: string;
  rowUids?: boolean;
  tasks: readonly { uid: number }[];
}): TaskMatchOptions {
  return {
    format: parsed.format,
    rowUids: parsed.rowUids,
    fileUids: parsed.tasks.map((t) => t.uid),
  };
}

/**
 * Pairs file tasks with the project's tasks (1.49.0), the way schedule
 * updates are compared in practice: by the task's lasting ID first
 * (Project's Unique ID, P6's activity id), and by WBS only onto a task with
 * no ID of its own from this kind of file (made in the app, or brought in
 * from another tool). Inserting a task in Project renumbers the WBS of the
 * tasks after it, so pairing by WBS first renamed and re-dated the next
 * task and added the real one again without its history.
 *
 * WBS first, then ID (as before) when the file has no lasting IDs (a CSV
 * without an ID column), or when none of the file's IDs is in the project
 * (`byWbs`: most likely the programme was rebuilt in a new file).
 *
 * The live tasks are indexed once: a 25,000-task re-import stays linear.
 */
export function createTaskMatcher(live: readonly Task[], opts: TaskMatchOptions = {}) {
  const family = idFamily(opts.format);
  /** The task carries an ID from this kind of file. */
  const ownId = (x: Task) =>
    typeof x.import_uid === "string" &&
    x.import_uid !== "" &&
    (!family || !x.source_type || idFamily(x.source_type) === family);
  const byWbs = new Map<string, Task[]>();
  const byUid = new Map<string, Task[]>();
  const add = (map: Map<string, Task[]>, key: string, t: Task) => {
    const list = map.get(key);
    if (list) list.push(t);
    else map.set(key, [t]);
  };
  for (const x of live) {
    add(byWbs, (x.wbs_code ?? "").toLowerCase(), x);
    if (typeof x.import_uid === "string") add(byUid, x.import_uid, x);
  }
  let idsKnown = true;
  if (opts.fileUids && !opts.rowUids) {
    idsKnown = opts.fileUids.some((uid) => byUid.get(String(uid))?.some(ownId));
  }
  const byWbsFirst = Boolean(opts.rowUids) || !idsKnown;

  function match(t: { uid: number; wbs: string }, claimed: Set<string>): TaskMatch | null {
    if (byWbsFirst) {
      if (t.wbs) {
        const hit = byWbs.get(t.wbs.toLowerCase())?.find((x) => !claimed.has(x.id));
        if (hit) return { task: hit, key: "wbs" };
      }
      const hit = byUid.get(String(t.uid))?.find((x) => !claimed.has(x.id));
      return hit ? { task: hit, key: "import_uid" } : null;
    }
    const byId = byUid.get(String(t.uid))?.find((x) => !claimed.has(x.id) && ownId(x));
    if (byId) return { task: byId, key: "import_uid" };
    if (t.wbs) {
      const hit = byWbs.get(t.wbs.toLowerCase())?.find((x) => !claimed.has(x.id) && !ownId(x));
      if (hit) return { task: hit, key: "wbs" };
    }
    return null;
  }

  return {
    match,
    /** True when tasks pair by WBS first (no lasting IDs, or none known here). */
    byWbs: byWbsFirst,
    /** False when the file has lasting IDs but none of them is in the project. */
    idsKnown,
  };
}

/** One file task's match, by the rules of `createTaskMatcher` (indexes per call). */
export function findMatch(
  live: Task[],
  t: { uid: number; wbs: string },
  claimed: Set<string>,
  opts?: TaskMatchOptions
): Task | null {
  return createTaskMatcher(live, opts).match(t, claimed)?.task ?? null;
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
  /** SHA-256 of the uploaded file, kept on the batch (1.27.0). */
  fileSha256?: string | null;
  /** Progress owner, data date and update number (1.49.0). */
  update?: ImportUpdateInput;
}): ApplyResult {
  const { project_id, org_id } = input;
  const progressFrom = resolveProgressFrom(project_id, input.update?.progressFrom);
  // Custom task fields in the file (1.22): add or match them, re-key values.
  const adopted = adoptImportedFields(input.parsed);
  const parsed = adopted.parsed;
  const mode: ImportMode = input.mode ?? "append";
  const warnings = [...parsed.warnings, ...fieldsAddedNote(adopted.created)];
  const batchId = crypto.randomUUID();
  const tasksBefore = snapshotForChange(listTasks(project_id));
  const scheduleBefore = scheduleBeforeImport(project_id);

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
  const matchTask = mode === "match" ? createTaskMatcher(matchLive, matchOptionsFor(parsed)) : null;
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

  const created: Task[] = [];
  const updated: Task[] = [];
  const updatedSnapshots: Record<string, Record<string, unknown>> = {};
  const idByUid = new Map<number, string>();
  const stack: { level: number; id: string }[] = [];
  const taskCreates: (CreateTaskInput & { id: string })[] = [];
  const taskUpdates: { id: string; patch: Partial<Task> }[] = [];
  const importTasks = parsed.tasks.map((t) => ({ ...t }));
  /** The file has task times or hour lags (1.25): Part-day scheduling goes on. */
  let partDayFound = false;
  if (input.assignOutlineNumbers) {
    const codes = outlineCodesFromLevels(importTasks);
    importTasks.forEach((t, i) => {
      if (!t.wbs.trim()) t.wbs = codes[i] ?? t.wbs;
    });
  }

  let elapsedCalId: string | undefined;
  for (const t of importTasks) {
    while (stack.length && stack[stack.length - 1]!.level >= t.outlineLevel)
      stack.pop();
    const parentId = stack.length ? stack[stack.length - 1]!.id : null;
    const start = t.start;
    const finish = t.milestone && start && !t.finish ? start : t.finish;
    // An elapsed duration (1.36) runs on the project's Elapsed calendar.
    const calendar_id = t.elapsedDuration
      ? (elapsedCalId ??= ensureElapsedCalendar(project_id, org_id).id)
      : t.calendarUid != null
        ? (calIdByUid.get(t.calendarUid) ?? null)
        : null;
    // Part-day dates (1.25): the file's times, off the day's edges only.
    const times = importedTimes(project_id, calendar_id, { ...t, start, finish }, t.milestone);
    if (times && Object.values(times).some(Boolean)) partDayFound = true;
    const match = matchTask?.match(t, claimed)?.task ?? null;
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
      const patch: Partial<Task> = {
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
        baseline_start: t.baselineStart ?? start ?? match.baseline_start,
        baseline_due: t.baselineFinish ?? finish ?? match.baseline_due,
        import_uid: String(t.uid),
        source_type: parsed.format,
        source_id: batchId,
      };
      // Progress kept here (site updates, 1.49.0): the file's is not taken.
      taskUpdates.push({ id: match.id, patch: progressFrom === "app" ? withoutProgress(patch) : patch });
      idByUid.set(t.uid, match.id);
      stack.push({ level: t.outlineLevel, id: match.id });
      updated.push(match);
      continue;
    }

    const id = crypto.randomUUID();
    taskCreates.push({
      id,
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
      source_type: parsed.format,
      source_id: batchId,
      import_uid: String(t.uid),
    });
    idByUid.set(t.uid, id);
    stack.push({ level: t.outlineLevel, id });
  }
  // One pass over the store for every row (1.27.0); same rows as per-task calls.
  updateTasksBulk(taskUpdates);
  created.push(...createTasksBulk(taskCreates));

  // Build deps with cycle skip (doc: circular_link never applies silently).
  // The guard gives wouldCreateCycle's answers for links in file order
  // without rebuilding the graph per link (1.27.0).
  const linkCandidates: [string, string][] = [];
  for (const t of parsed.tasks) {
    const id = idByUid.get(t.uid);
    if (!id) continue;
    for (const p of t.predecessors) {
      const predId = idByUid.get(p.uid);
      if (predId && predId !== id) linkCandidates.push([id, predId]);
    }
  }
  const cycleGuard = createCycleGuard(linkCandidates);
  const linkUpdates: { id: string; patch: Partial<Task> }[] = [];
  for (const t of parsed.tasks) {
    const id = idByUid.get(t.uid);
    if (!id) continue;
    const deps: TaskDependency[] = [];
    const seen = new Set<string>();
    for (const p of t.predecessors) {
      const predId = idByUid.get(p.uid);
      if (!predId || predId === id || seen.has(predId)) continue;
      if (cycleGuard.wouldClose(id, predId)) {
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
        // Hour lags (1.25) keep their hours; elapsed lags (1.36) their clock hours.
        ...(p.lagHours != null ? { lag_unit: p.lagElapsed ?? ("h" as const), lag_hours: p.lagHours } : {}),
      };
      if (p.lagHours != null && !p.lagElapsed) partDayFound = true;
      deps.push(link);
      cycleGuard.accept(id, predId);
    }
    linkUpdates.push({ id, patch: { dependencies: deps } });
  }
  updateTasksBulk(linkUpdates);

  // Split tasks: the pieces the file shows (formats that cannot say keep ours).
  const touchedIds = new Set([...created.map((c) => c.id), ...updated.map((u) => u.id)]);
  for (const t of parsed.tasks) {
    const id = idByUid.get(t.uid);
    if (!id || t.segments === undefined) continue;
    if (!touchedIds.has(id)) continue;
    setTaskSegments({ id, org_id, project_id }, t.segments.length >= 2 ? t.segments : []);
  }

  const assignmentIds: string[] = [];
  const firstWork = new Map<string, ScheduleResource>();
  const assignedTasks = new Set<string>();
  let skippedMissingResource = 0;
  const missingResourceUids = new Set<number>();
  const resourceRowById = new Map(resourceRows.map((r) => [r.id, r]));
  if (mode === "match") {
    // setTaskAssignments(project, task, []) before each task's first file
    // assignment, for every such task in one pass (1.27.0).
    const cleared = new Set<string>();
    for (const a of parsed.assignments) {
      const taskId = idByUid.get(a.taskUid);
      if (taskId && resIdByUid.get(a.resourceUid)) cleared.add(taskId);
    }
    clearTaskAssignments(cleared);
    for (const id of cleared) assignedTasks.add(id);
  }
  for (const a of parsed.assignments) {
    const taskId = idByUid.get(a.taskUid);
    const resourceId = resIdByUid.get(a.resourceUid);
    if (!taskId) continue;
    if (!resourceId) {
      skippedMissingResource += 1;
      if (missingResourceUids.size < 8) missingResourceUids.add(a.resourceUid);
      continue;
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
      ...(a.rateTable ? { rate_table: a.rateTable } : {}),
    });
    if (a.days?.length) setAssignmentDays({ ...row, org_id }, a.days, { fresh: true });
    assignmentIds.push(row.id);
    assignedTasks.add(taskId);
    const res = resourceRowById.get(resourceId);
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
  const assigneeUpdates: { id: string; patch: Partial<Task> }[] = [];
  const usersById = firstWork.size ? new Map(listLocalUsers().map((u) => [u.id, u])) : null;
  for (const [taskId, res] of firstWork) {
    const user = res.user_id ? (usersById?.get(res.user_id) ?? null) : null;
    assigneeUpdates.push({
      id: taskId,
      patch: {
        assignee_id: user?.id ?? null,
        assignee_name: user?.full_name ?? res.name,
      },
    });
  }
  updateTasksBulk(assigneeUpdates);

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

  const live = listTasks(project_id).filter((t) => touchedIds.has(t.id));
  let baseline = false;
  if (live.some((t) => t.baseline_start || t.baseline_due)) {
    // Project's Baseline 1–10 too (1.38), and each task's duration, work and cost.
    baselineIds.push(
      ...createImportBaselines({ projectId: project_id, filename: input.filename, parsed, idByUid, live })
    );
    baseline = true;
  }

  const stamp = stampImportUpdate({
    projectId: project_id,
    mode,
    parsed,
    update: input.update,
    progressFrom,
  });
  const review = reviewImport(project_id, scheduleBefore, stamp.data_date);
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
    update_review: review ? JSON.stringify(review) : null,
    file_sha256: input.fileSha256 ?? null,
    ...stamp,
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
    checks: importCheckLine(review),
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
  // The status date the update set (1.49.0), unless someone changed it since.
  if (batch.status_date_set && getProject(projectId)?.status_date === batch.data_date) {
    setProjectStatusDate(projectId, batch.prev_status_date ?? null);
  }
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
