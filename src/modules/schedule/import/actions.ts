"use server";

import { parseChangeSummary } from "@/modules/schedule/import/change-summary";
import { importCheckLine } from "@/modules/schedule/quality/import-review";
import { parseUpdateReview } from "@/modules/schedule/quality/types";
import { canViewProject } from "@/lib/permissions/project-acl";
import { preparePgRequest } from "@/lib/persistence/sync";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { logAudit } from "@/lib/audit/log";
import { commitLiveProject } from "@/lib/live/resolve-project";
import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import { trackTaskChanges } from "@/modules/notifications/task-change-notify";
import { requirePermission } from "@/lib/permissions/check";
import { isUpload } from "@/lib/files/store";
import type { WorkCalendar } from "@/lib/working-days";
import { dayEndTime, dayStartTime, hasTimes, spanWorkMinutes, workClock } from "@/lib/schedule/part-day";
import { elapsedHoursOf, projectCalendarOf } from "@/lib/schedule/elapsed";
import { hasWorkingTimes } from "@/lib/schedule/working-time";
import { parseAvailability, type AvailabilityPeriod } from "@/lib/schedule/availability";
import { taskHoursPerDay } from "@/modules/schedule/part-day-server";
import { deadlineDate } from "@/lib/schedule/deadline";
import { contractDeadlineDates } from "@/modules/schedule/deadlines";
import { workingDayTest, workingHoursTest } from "@/lib/schedule/overallocation";
import { spreadAssignment } from "@/lib/schedule/timephased";
import { requireSession } from "@/modules/auth/actions";
import { SampleQaProjectError } from "@/lib/persistence/state";
import {
  autoWbsNumberingEnabled,
  createProjectFromWizard,
  getProject,
} from "@/modules/projects/store";
import { BLANK_TEMPLATE_ID } from "@/modules/projects/template-ids";
import { projectForSession } from "@/modules/projects/resolve";
import {
  applyCanonical,
  nextImportUpdateNo,
  resolveProgressFrom,
  undoLastImport,
  type ImportUpdateInput,
} from "@/modules/schedule/import/apply";
import { diffScheduleImport } from "@/modules/schedule/import/diff";
import {
  convertMspdiToFormat,
  mppRefuseMessage,
  mppSidecarStatus,
} from "@/modules/schedule/import/mpp-sidecar";
import { parseSchedule } from "@/modules/schedule/import/parse";
import {
  attachResourceUids,
  blockingValidationError,
  parseCsvRemap,
  previewFrom,
} from "@/modules/schedule/import/preview";
import {
  applyScheduleDiffSelection,
  scheduleDiffSelectionSchema,
  type ScheduleDiffSelection,
} from "@/modules/schedule/import/selective-apply";
import {
  assignExportMspUids,
  assignExportUids,
} from "@/modules/schedule/import/stable-uid";
import {
  EXPORT_STAYS_IN_PMTU,
  IMPORT_MODES,
  REPLACE_CONFIRM_TEXT,
  type CsvRemap,
  type ImportMode,
} from "@/modules/schedule/import/types";
import { validateCanonicalSchedule } from "@/modules/schedule/import/validate";
import {
  formatValidationReportJson,
  formatValidationReportText,
  reportPayloadFromValidation,
  validationReportBasename,
} from "@/modules/schedule/import/validation-report";
import {
  exportMspXml,
  tasksToExportShape,
  type MspExportBaseline,
} from "@/modules/schedule/import/msp-xml";
import {
  BASELINE_SLOTS,
  baselineInSlot,
  latestBaselineOf,
  type BaselineTask,
} from "@/modules/schedule/baselines";
import { checkExportForProject } from "@/modules/schedule/import/project-check-server";
import {
  addResource,
  currentStandardRate,
  effectiveRateRows,
  assignmentDaysByAssignment,
  getCalendar,
  getResource,
  listResourceRates,
  normalizeRateRows,
  sameRateRows,
  setRateInForce,
  setResourceRates,
  lastImportBatch,
  listImportBatches,
  listAssignments,
  listCalendars,
  listResources,
  overallocCalendars,
  projectWorkCalendar,
  setTaskAssignments,
  taskWorkCalendar,
  updateCalendar,
  updateResource,
  type RateInput,
  type ScheduleResource,
  type ScheduleResourcePatch,
} from "@/modules/schedule/import/store";
import {
  createResourceSchema,
  setTaskAssignmentsSchema,
  updateResourceSchema,
  type TaskEffortFields,
} from "@/modules/schedule/resource-schemas";
import { getCostCode, listCostCodes } from "@/modules/budget/store";
import { projectScheduleCost } from "@/modules/budget/schedule-cost";
import { segmentsByTask } from "@/modules/schedule/segments-store";
import { rateInForce, rollUpTaskCosts, type RateRow } from "@/lib/schedule/cost-loading";
import { tzDateIso } from "@/lib/schedule/progress";
import { listLocalUsers } from "@/lib/auth/local-users";
import {
  listTasks,
  reparentTask,
  updateTask,
  wouldNestUnderDescendant,
} from "@/modules/tasks/store";
import { ganttFields } from "@/modules/custom-fields/compute";
import type { WireValue } from "@/lib/formula/indicators";
import { withSummaryDates } from "@/lib/schedule/summary-dates";

export async function previewScheduleImportAction(formData: FormData) {
  const session = await requireSession();
  const projectId = formData.get("project_id");
  if (projectId) {
    await requirePermission(session, "schedule.import", {
      projectId: String(projectId),
    });
    const project = projectForSession(session, projectId);
    if (!project)
      return { ok: false as const, error: "Choose a valid project." };
  } else {
    await requirePermission(session, "projects.create");
    await requirePermission(session, "schedule.import");
  }
  const upload = formData.get("file");
  if (!isUpload(upload)) {
    return {
      ok: false as const,
      error:
        "Drop or choose a schedule file (XML, MPP/MPT/MPX, CSV, XLSX, XER, or MPXJ formats .pp/.ppx/.gan/.planner).",
    };
  }
  const bytes = new Uint8Array(await upload.arrayBuffer());
  const csvRemap = parseCsvRemap(formData.get("csv_remap"));
  const parsed = parseSchedule(upload.name, bytes, { csvRemap });
  if (!parsed.ok) return { ok: false as const, error: parsed.error };
  const payloadB64 = Buffer.from(bytes).toString("base64");
  const preview = previewFrom(parsed.parsed, upload.name, payloadB64);
  attachResourceUids(preview, parsed.parsed);
  return { ok: true as const, preview };
}

function decodePayload(payloadB64: string) {
  return Uint8Array.from(Buffer.from(payloadB64, "base64"));
}

function parseMode(raw: unknown): ImportMode {
  const v = String(raw ?? "append");
  return (IMPORT_MODES as readonly string[]).includes(v)
    ? (v as ImportMode)
    : "append";
}

/**
 * Rebuild a downloadable validation report from the same parse path as preview.
 * Agent C / wizard can also call `downloadValidationReport` client-side from
 * `preview.validation` without this round-trip.
 */
export async function scheduleValidationReportAction(input: {
  filename: string;
  payloadB64: string;
  csvRemap?: CsvRemap;
  projectId?: string | null;
  format?: "text" | "json";
}) {
  const session = await requireSession();
  if (input.projectId) {
    await requirePermission(session, "schedule.import", {
      projectId: String(input.projectId),
    });
    const project = projectForSession(session, input.projectId);
    if (!project)
      return { ok: false as const, error: "Choose a valid project." };
  } else {
    await requirePermission(session, "projects.create");
    await requirePermission(session, "schedule.import");
  }
  const bytes = decodePayload(input.payloadB64);
  const parsed = parseSchedule(input.filename || "import.xml", bytes, {
    csvRemap: parseCsvRemap(input.csvRemap),
  });
  if (!parsed.ok) return { ok: false as const, error: parsed.error };
  const report = validateCanonicalSchedule(parsed.parsed);
  const payload = reportPayloadFromValidation(
    {
      filename: input.filename,
      format: parsed.parsed.format,
      name: parsed.parsed.name,
    },
    report
  );
  const kind = input.format === "json" ? "json" : "text";
  const body =
    kind === "json"
      ? formatValidationReportJson(payload)
      : formatValidationReportText(payload);
  return {
    ok: true as const,
    format: kind,
    filename: `${validationReportBasename(input.filename)}.${kind === "json" ? "json" : "txt"}`,
    body,
    report,
  };
}

export async function remapSchedulePreviewAction(input: {
  filename: string;
  payloadB64: string;
  csvRemap?: CsvRemap;
  projectId?: string | null;
}) {
  const session = await requireSession();
  if (input.projectId) {
    await requirePermission(session, "schedule.import", {
      projectId: String(input.projectId),
    });
    const project = projectForSession(session, input.projectId);
    if (!project)
      return { ok: false as const, error: "Choose a valid project." };
  } else {
    await requirePermission(session, "projects.create");
    await requirePermission(session, "schedule.import");
  }
  const bytes = decodePayload(input.payloadB64);
  const parsed = parseSchedule(input.filename || "import.csv", bytes, {
    csvRemap: parseCsvRemap(input.csvRemap),
  });
  if (!parsed.ok) return { ok: false as const, error: parsed.error };
  const preview = previewFrom(parsed.parsed, input.filename, input.payloadB64);
  attachResourceUids(preview, parsed.parsed);
  return { ok: true as const, preview };
}

export async function applyScheduleImportAction(input: {
  projectId: string;
  filename: string;
  payloadB64: string;
  mode?: ImportMode;
  replaceConfirm?: string;
  csvRemap?: CsvRemap;
  assignOutlineNumbers?: boolean;
  /** Progress owner, data date and update number (1.49.0). */
  update?: ImportUpdateInput;
}) {
  const session = await requireSession();
  await requirePermission(session, "schedule.import", {
    projectId: input.projectId,
  });
  const project = projectForSession(session, input.projectId);
  if (!project) return { ok: false as const, error: "Choose a valid project." };
  const mode = parseMode(input.mode);
  if (mode === "replace" && input.replaceConfirm !== REPLACE_CONFIRM_TEXT) {
    return {
      ok: false as const,
      error: `Replace schedule requires typing ${REPLACE_CONFIRM_TEXT} to confirm.`,
    };
  }
  const bytes = decodePayload(input.payloadB64);
  const parsed = parseSchedule(input.filename || "import.xml", bytes, {
    csvRemap: parseCsvRemap(input.csvRemap),
  });
  if (!parsed.ok) return { ok: false as const, error: parsed.error };
  const blocked = blockingValidationError(parsed.parsed);
  if (blocked) return { ok: false as const, error: blocked };
  // The project team gets one summary of what the import changed (1.54.0).
  const changeNotice = trackTaskChanges(project.id);
  let result;
  try {
    result = applyCanonical({
      org_id: session.org_id,
      project_id: project.id,
      filename: input.filename,
      actor: { id: session.sub, name: session.full_name },
      parsed: parsed.parsed,
      mode,
      replaceConfirm: input.replaceConfirm,
      assignOutlineNumbers: input.assignOutlineNumbers,
      update: input.update,
    });
  } catch (err) {
    return { ok: false as const, error: (err as Error).message };
  }
  await logAudit({
    session,
    org_id: session.org_id,
    action: "schedule_imported",
    entity_type: "project",
    entity_id: project.id,
    entity_label: input.filename,
    project_id: project.id,
    after_data: {
      mode,
      created: result.created,
      updated: result.updated,
      replaced: result.replaced,
      calendars: result.calendars,
      resources: result.resources,
      backup: result.backup,
      unsupported: parsed.parsed.unsupported.map((u) => u.field),
    },
  });
  revalidatePath(`/projects/${project.id}/schedule`);
  revalidatePath(`/projects/${project.id}/tasks`);
  await changeNotice.notify(session, { source: input.filename, summary: true });
  // SQL SoT + 6 workers: other workers 404 unless this write is committed first.
  await flushPersistence(null);
  return { ok: true as const, ...result };
}

/**
 * Match-mode diff for Agent C compare UI.
 * Returns added / removed / modified / unchanged with field-level deltas + protection flags.
 */
export async function diffScheduleImportAction(input: {
  projectId: string;
  filename: string;
  payloadB64: string;
  csvRemap?: CsvRemap;
  assignOutlineNumbers?: boolean;
  /** Who keeps progress (1.49.0); default: the project's choice. */
  progressFrom?: "file" | "app";
}) {
  const session = await requireSession();
  await requirePermission(session, "schedule.import", {
    projectId: input.projectId,
  });
  const project = projectForSession(session, input.projectId);
  if (!project) return { ok: false as const, error: "Choose a valid project." };
  const bytes = decodePayload(input.payloadB64);
  const parsed = parseSchedule(input.filename || "import.xml", bytes, {
    csvRemap: parseCsvRemap(input.csvRemap),
  });
  if (!parsed.ok) return { ok: false as const, error: parsed.error };
  const diff = diffScheduleImport({
    projectId: project.id,
    parsed: parsed.parsed,
    assignOutlineNumbers: input.assignOutlineNumbers,
    progressFrom: resolveProgressFrom(project.id, input.progressFrom),
  });
  return { ok: true as const, diff, format: parsed.parsed.format };
}

/**
 * Selective apply: accept_all | reject_all | accept_selected (change IDs from diff).
 * zod → permission → write → audit → flushPersistence.
 */
export async function applyScheduleDiffSelectionAction(input: {
  projectId: string;
  filename: string;
  payloadB64: string;
  selection: ScheduleDiffSelection;
  csvRemap?: CsvRemap;
  assignOutlineNumbers?: boolean;
  /** Progress owner, data date and update number (1.49.0). */
  update?: ImportUpdateInput;
}) {
  const session = await requireSession();
  await requirePermission(session, "schedule.import", {
    projectId: input.projectId,
  });
  const project = projectForSession(session, input.projectId);
  if (!project) return { ok: false as const, error: "Choose a valid project." };
  const selectionParsed = scheduleDiffSelectionSchema.safeParse(input.selection);
  if (!selectionParsed.success) {
    return {
      ok: false as const,
      error: selectionParsed.error.issues[0]?.message ?? "Invalid selection.",
    };
  }
  const bytes = decodePayload(input.payloadB64);
  const parsed = parseSchedule(input.filename || "import.xml", bytes, {
    csvRemap: parseCsvRemap(input.csvRemap),
  });
  if (!parsed.ok) return { ok: false as const, error: parsed.error };
  // The project team gets one summary of what the import changed (1.54.0).
  const changeNotice = trackTaskChanges(project.id);
  let result;
  try {
    result = applyScheduleDiffSelection({
      org_id: session.org_id,
      project_id: project.id,
      filename: input.filename,
      actor: { id: session.sub, name: session.full_name },
      parsed: parsed.parsed,
      selection: selectionParsed.data,
      assignOutlineNumbers: input.assignOutlineNumbers,
      update: input.update,
    });
  } catch (err) {
    return { ok: false as const, error: (err as Error).message };
  }
  await logAudit({
    session,
    org_id: session.org_id,
    action: "schedule_import_diff_applied",
    entity_type: "project",
    entity_id: project.id,
    entity_label: input.filename,
    project_id: project.id,
    after_data: {
      mode: selectionParsed.data.mode,
      created: result.created,
      updated: result.updated,
      removed: result.removed,
      skipped: result.skipped,
      rejected: result.rejected,
      appliedChangeIds: result.appliedChangeIds,
      skippedChangeIds: result.skippedChangeIds,
    },
  });
  revalidatePath(`/projects/${project.id}/schedule`);
  revalidatePath(`/projects/${project.id}/tasks`);
  await changeNotice.notify(session, { source: input.filename, summary: true });
  await flushPersistence(null);
  return { ok: true as const, ...result };
}

export async function createProjectFromImportAction(input: {
  filename: string;
  payloadB64: string;
  name?: string;
  code?: string;
  csvRemap?: CsvRemap;
  assignOutlineNumbers?: boolean;
}) {
  const session = await requireSession();
  await requirePermission(session, "projects.create");
  await requirePermission(session, "schedule.import");
  const bytes = decodePayload(input.payloadB64);
  const parsed = parseSchedule(input.filename || "import.xml", bytes, {
    csvRemap: parseCsvRemap(input.csvRemap),
  });
  if (!parsed.ok) return { ok: false as const, error: parsed.error };
  const blocked = blockingValidationError(parsed.parsed);
  if (blocked) return { ok: false as const, error: blocked };
  const needsProjectTitle =
    parsed.parsed.format === "msp_xml" ||
    parsed.parsed.format === "mpp" ||
    parsed.parsed.format === "mpx" ||
    parsed.parsed.format === "mpt";
  const name = (input.name || parsed.parsed.name || "").trim().slice(0, 200);
  if (needsProjectTitle && !name) {
    return {
      ok: false as const,
      error:
        "This Microsoft Project file has no Title or Name. Set Title in Project Information before exporting.",
    };
  }
  const projectName = name || "Imported project";
  let project;
  try {
    ({ project } = createProjectFromWizard({
      org_id: session.org_id,
      name: projectName,
      code: input.code || undefined,
      template_id: BLANK_TEMPLATE_ID,
      creator: { id: session.sub, name: session.full_name },
    }));
  } catch (err) {
    if (err instanceof SampleQaProjectError) {
      return { ok: false as const, error: err.message };
    }
    throw err;
  }
  let result;
  try {
    result = applyCanonical({
      org_id: session.org_id,
      project_id: project.id,
      filename: input.filename,
      actor: { id: session.sub, name: session.full_name },
      parsed: parsed.parsed,
      mode: "append",
      assignOutlineNumbers: input.assignOutlineNumbers,
    });
  } catch (err) {
    await flushPersistence(null);
    return { ok: false as const, error: (err as Error).message, project };
  }
  await logAudit({
    session,
    org_id: session.org_id,
    action: "schedule_imported",
    entity_type: "project",
    entity_id: project.id,
    entity_label: input.filename,
    project_id: project.id,
    after_data: {
      mode: "append",
      created: result.created,
      created_from: "projects_new",
    },
  });
  revalidatePath("/");
  revalidatePath("/projects");
  revalidatePath(`/projects/${project.id}`);
  revalidatePath(`/projects/${project.id}/schedule`);
  // Commit + SQL read-back before returning the id. The wizard does
  // location.assign to /projects/{id}/schedule; that GET often lands on
  // another of the 8 workers and notFound()s if the row is still RAM-only.
  if (!(await commitLiveProject(project.id))) {
    // Do not invite a second import — the project likely exists; open list.
    return {
      ok: false as const,
      error:
        "Project was saved but peers are still catching up. Open Projects and click it — do not import the same file again.",
      project,
      openProjectsList: true as const,
    };
  }
  return { ok: true as const, project: getProject(project.id) ?? project, ...result };
}

export async function undoScheduleImportAction(projectId: string) {
  const session = await requireSession();
  await requirePermission(session, "schedule.import", { projectId });
  const project = projectForSession(session, projectId);
  if (!project) return { ok: false as const, error: "Choose a valid project." };
  const res = undoLastImport(project.id);
  if (!res.ok) return res;
  await logAudit({
    session,
    org_id: session.org_id,
    action: "msp_xml_import_undone",
    entity_type: "project",
    entity_id: project.id,
    entity_label: res.filename,
    project_id: project.id,
    after_data: res,
  });
  revalidatePath(`/projects/${project.id}/schedule`);
  await flushPersistence(null);
  return res;
}

export async function exportScheduleXmlAction(projectId: string) {
  const session = await requireSession();
  await requirePermission(session, "schedule.export", { projectId });
  const project = getProject(projectId);
  if (!project || project.org_id !== session.org_id) {
    return { ok: false as const, error: "Project not found." };
  }
  const tasks = listTasks(projectId);
  const idToUid = assignExportUids(tasks);
  const cals = listCalendars(projectId);
  const calUidByRow = assignExportMspUids(cals);
  const calendars = cals.length
    ? cals.map((c) => ({
        uid: calUidByRow.get(c.id) ?? 1,
        name: c.name,
        isBase: c.is_project_calendar,
        hoursPerDay: c.hours_per_day,
        weekdays: (() => {
          const w = [false, false, false, false, false, false, false];
          for (const d of c.weekdays)
            if (d.day >= 0 && d.day <= 6) w[d.day] = d.working;
          return w;
        })(),
        exceptions: c.exceptions,
        // Shift hours (release H); none = written as before.
        workingTimes: c.working_times ?? null,
      }))
    : [
        {
          uid: 1,
          name: "Standard",
          isBase: true,
          hoursPerDay: 8,
          weekdays: [false, true, true, true, true, true, false],
          exceptions: [],
        },
      ];
  const calUidById = calUidByRow;
  const today = tzDateIso();
  // Costs as the app loads them: resources × rates, else the task's own figure.
  const cost = projectScheduleCost(projectId, { today, tasks });
  const rolled = rollUpTaskCosts(tasks, cost.byTask);
  const costByAssignment = new Map(
    cost.byAssignment.map((a) => [`${a.task_id}:${a.resource_id}`, a.cost])
  );
  const resourceCostTasks = new Set(
    cost.byAssignment.filter((a) => a.cost > 0).map((a) => a.task_id)
  );
  const resourceRows = listResources(projectId);
  const resUidById = assignExportMspUids(resourceRows);
  const resources = resourceRows.map((r) => {
    const rates = effectiveRateRows(r);
    return {
      uid: resUidById.get(r.id) ?? 1,
      name: r.name,
      type: r.type,
      standardRate: rates.length ? currentStandardRate(rates, today) : (r.standard_rate ?? null),
      overtimeRate: rates.length ? (rateInForce(rates as RateRow[], today)?.overtime_rate ?? null) : null,
      costPerUse: r.cost_per_use ?? null,
      rates: rates.map((x) => ({
        effectiveFrom: x.effective_from,
        standardRate: x.standard_rate,
        overtimeRate: x.overtime_rate ?? null,
      })),
      // Tables B–E, Max units and units over time (1.40).
      otherRates: Object.fromEntries(
        OTHER_RATE_TABLES.map((t) => [
          t,
          effectiveRateRows(r, t).map((x) => ({
            effectiveFrom: x.effective_from,
            standardRate: x.standard_rate,
            overtimeRate: x.overtime_rate ?? null,
          })),
        ]).filter(([, rows]) => rows!.length)
      ),
      maxUnits: r.max_units ?? null,
      availability: r.availability ?? null,
    };
  });
  const taskById = new Map(tasks.map((x) => [x.id, x]));
  // Assignments edited by hand go out with their hours by day.
  const typedDays = assignmentDaysByAssignment([projectId]);
  const spreadCalendars = overallocCalendars();
  const resourceById = new Map(resourceRows.map((r) => [r.id, r]));
  const handEditedDays = (a: (typeof assignmentRows)[number]) => {
    const typed = typedDays.get(a.id);
    const task = taskById.get(a.task_id);
    const res = resourceById.get(a.resource_id);
    if (!typed?.length || !task?.start_date || !res) return null;
    const ref = {
      id: task.id,
      start_date: task.start_date.slice(0, 10),
      end_date: (task.end_date ?? task.start_date).slice(0, 10),
      calendar_id: task.calendar_id,
      project_id: task.project_id,
    };
    const spread = spreadAssignment(
      { units: a.units, work_hours: a.work_hours, contour: a.contour, days: typed, overtime_hours: a.overtime_hours },
      { start: ref.start_date, finish: ref.end_date, segments: spreadCalendars.segments?.(ref) ?? null },
      { hoursPerDay: spreadCalendars.hoursPerDay?.(ref) ?? null },
      { works: workingDayTest(ref, res, spreadCalendars), hoursOn: workingHoursTest(ref, res, spreadCalendars) }
    );
    // Project's hours by day are the day's work, overtime included.
    return spread.days.map((d) => ({ date: d.date, hours: d.overtime > 0 ? d.hours + d.overtime : d.hours }));
  };
  // Split tasks: their hours by day go out with the pauses (no hours in them).
  const pieces = segmentsByTask([projectId]);
  const splitDays = (a: (typeof assignmentRows)[number]) => {
    const task = taskById.get(a.task_id);
    const res = resourceById.get(a.resource_id);
    const segs = pieces.get(a.task_id);
    if (!segs || !task?.start_date || !res || res.type !== "work") return null;
    const ref = {
      id: task.id,
      start_date: task.start_date.slice(0, 10),
      end_date: (task.end_date ?? task.start_date).slice(0, 10),
      calendar_id: task.calendar_id,
      project_id: task.project_id,
    };
    const spread = spreadAssignment(
      { units: a.units, work_hours: a.work_hours, contour: a.contour, overtime_hours: a.overtime_hours },
      { start: ref.start_date, finish: ref.end_date, segments: segs },
      { hoursPerDay: spreadCalendars.hoursPerDay?.(ref) ?? null },
      { works: workingDayTest(ref, res, spreadCalendars), hoursOn: workingHoursTest(ref, res, spreadCalendars) }
    );
    return spread.days.map((d) => ({ date: d.date, hours: d.overtime > 0 ? d.hours + d.overtime : d.hours }));
  };
  const assignmentRows = listAssignments(projectId);
  const assignments = assignmentRows.flatMap((a) => {
    const taskUid = idToUid.get(a.task_id);
    const resourceUid = resUidById.get(a.resource_id);
    if (!taskUid || !resourceUid) return [];
    const days = handEditedDays(a);
    return [
      {
        taskUid,
        resourceUid,
        units: a.units,
        workHours:
          a.work_hours ??
          (days ? Math.round(days.reduce((s, d) => s + d.hours, 0) * 100) / 100 : null),
        ...(a.overtime_hours && a.overtime_hours > 0 ? { overtimeHours: a.overtime_hours } : {}),
        cost: costByAssignment.get(`${a.task_id}:${a.resource_id}`) ?? null,
        rateTable: a.rate_table ?? null,
        contour: a.contour ?? null,
        days,
        splitDays: days ? null : splitDays(a),
      },
    ];
  });
  // A task's overtime is its assignments' total (Project's task OvertimeWork).
  const overtimeByTask = new Map<string, number>();
  for (const a of assignmentRows) {
    if (a.overtime_hours && a.overtime_hours > 0 && resourceById.get(a.resource_id)?.type === "work") {
      overtimeByTask.set(a.task_id, Math.round(((overtimeByTask.get(a.task_id) ?? 0) + a.overtime_hours) * 100) / 100);
    }
  }
  /**
   * Whole days start and end at the day's working hours, so a re-import
   * reads them as whole days. Day-based 8-hour calendars keep the 08:00 /
   * 17:00 they always had (the file is unchanged).
   */
  const dayEdges = (
    t: {
      start_date: string | null;
      end_date: string | null;
      start_time?: string | null;
      end_time?: string | null;
      actual_start?: string | null;
      actual_finish?: string | null;
      actual_start_time?: string | null;
      actual_finish_time?: string | null;
    },
    calendarId: string | null
  ) => {
    const cal = taskWorkCalendar(projectId, calendarId);
    const hpd = taskHoursPerDay(projectId, calendarId);
    if (!hasWorkingTimes(cal) && hpd === 8) return {};
    const out: Record<string, string> = {};
    const start = t.start_date?.slice(0, 10);
    const end = t.end_date?.slice(0, 10);
    const set = (key: string, v: string | null | undefined) => {
      if (v) out[key] = v;
    };
    if (start && !t.start_time) set("start_time", dayStartTime(cal, start, hpd));
    if (end && !t.end_time) set("end_time", dayEndTime(cal, end, hpd));
    if (t.actual_start && !t.actual_start_time) set("actual_start_time", dayStartTime(cal, t.actual_start.slice(0, 10), hpd));
    if (t.actual_finish && !t.actual_finish_time) set("actual_finish_time", dayEndTime(cal, t.actual_finish.slice(0, 10), hpd));
    return out;
  };
  const partDayHours = (
    t: { start_date: string | null; end_date: string | null; start_time?: string | null; end_time?: string | null },
    calendarId: string | null
  ) => {
    const clock = workClock(t.start_date!, taskWorkCalendar(projectId, calendarId), taskHoursPerDay(projectId, calendarId));
    return (
      spanWorkMinutes(
        { start: t.start_date, finish: t.end_date, start_time: t.start_time, end_time: t.end_time },
        clock
      ) / 60
    );
  };
  // Baselines (1.38): Baseline (0) is each task's own baseline dates with the
  // figures of the baseline numbered 0 (else the newest baseline, as the Gantt
  // compares with); Baseline 1–10 are the baselines saved or imported with
  // those numbers. Summaries carry their subtasks' work and cost added up.
  const baselineSets: { number: number; entries: Map<string, BaselineTask>; work: Record<string, number>; cost: Record<string, number> | null }[] = [];
  for (const n of BASELINE_SLOTS) {
    const b = n === 0 ? (baselineInSlot(projectId, 0) ?? latestBaselineOf(projectId)) : baselineInSlot(projectId, n);
    if (!b) continue;
    const ownWork: Record<string, number> = {};
    const ownCost: Record<string, number> = {};
    for (const e of b.tasks) {
      if (typeof e.work === "number") ownWork[e.id] = e.work;
      if (typeof e.cost === "number") ownCost[e.id] = e.cost;
    }
    baselineSets.push({
      number: n,
      entries: new Map(b.tasks.map((e) => [e.id, e])),
      work: rollUpTaskCosts(tasks, ownWork),
      cost: b.costs ? rollUpTaskCosts(tasks, ownCost) : null,
    });
  }
  const baselinesOf = (
    t: { id: string; baseline_start: string | null; baseline_due: string | null },
    calendarId: string | null
  ): MspExportBaseline[] => {
    const own = t.baseline_start || t.baseline_due;
    const out: MspExportBaseline[] = [];
    for (const set of baselineSets) {
      const e = set.entries.get(t.id);
      const ownDates = set.number === 0 && own;
      if (!e && !ownDates) continue;
      const work = set.work[t.id] ?? (typeof e?.work === "number" ? e.work : null);
      out.push({
        number: set.number,
        start: ownDates ? (t.baseline_start ?? t.baseline_due) : (e?.start_date ?? null),
        finish: ownDates ? (t.baseline_due ?? t.baseline_start) : (e?.end_date ?? null),
        duration_hours:
          typeof e?.duration === "number"
            ? Math.round(e.duration * taskHoursPerDay(projectId, calendarId) * 100) / 100
            : null,
        work_hours: work,
        cost: set.cost ? (set.cost[t.id] ?? (e ? 0 : null)) : null,
      });
    }
    if (own && !out.some((b) => b.number === 0)) {
      out.push({ number: 0, start: t.baseline_start ?? t.baseline_due, finish: t.baseline_due ?? t.baseline_start });
    }
    return out;
  };
  // Contract-generated tasks export their contract deadline, as the Gantt shows it.
  const contractDeadlines = contractDeadlineDates(tasks);
  const exportTasks = tasksToExportShape(withSummaryDates(tasks), idToUid).map((t) => {
    const calendarId = taskById.get(t.id)?.calendar_id;
    const own = taskById.get(t.id)?.cost_amount ?? null;
    // Summaries carry their subtasks' total; tasks the schedule does not
    // cost (cancelled, N/A) keep their own figure.
    const total = rolled[t.id] ?? (t.summary ? null : own);
    const fixed = !t.summary && !resourceCostTasks.has(t.id) && own != null && own > 0 ? own : null;
    // Elapsed durations (1.36) need no calendar in Project: they run round the clock.
    const elapsed = !t.summary && !t.milestone && Boolean(taskById.get(t.id)?.elapsed_duration) && Boolean(t.start_date);
    return {
      ...t,
      calendarUid: calendarId && !elapsed ? calUidById.get(calendarId) : undefined,
      cost_amount: total,
      fixed_cost: fixed,
      deadline: deadlineDate(taskById.get(t.id) ?? t, contractDeadlines),
      segments: t.summary ? null : (pieces.get(t.id) ?? null),
      overtime_hours: t.summary ? null : (overtimeByTask.get(t.id) ?? null),
      // Part-day dates (1.25): a task with times exports its working hours.
      duration_hours: elapsed
        ? elapsedHoursOf(t)
        : !t.summary && t.start_date && hasTimes(t)
          ? partDayHours(t, calendarId ?? null)
          : null,
      ...dayEdges(t, calendarId ?? null),
      ...(elapsed ? { elapsed: true } : {}),
      baselines: baselinesOf(t, calendarId ?? null),
    };
  });
  // Custom task fields (1.22): definitions, and each task's values (formulas worked out now).
  const fields = ganttFields(projectId, tasks, { contractDeadlines });
  const fieldRow = new Map(fields.ids.map((id, i) => [id, i]));
  const fieldValues: Record<string, Record<string, WireValue>> = {};
  for (const t of tasks) {
    const i = fieldRow.get(t.id);
    if (i === undefined) continue;
    const row: Record<string, WireValue> = {};
    for (const [k, col] of Object.entries(fields.values)) row[k] = col[i] ?? null;
    fieldValues[t.id] = row;
  }
  const projectCalendar = projectCalendarOf(cals) ?? undefined;
  const xml = exportMspXml({
    projectName: project.code
      ? `${project.code} · ${project.name}`
      : project.name,
    tasks: exportTasks,
    calendars,
    projectCalendarUid: projectCalendar ? calUidByRow.get(projectCalendar.id) : undefined,
    resources,
    assignments,
    customFields: fields.defs.length ? { defs: fields.defs, values: fieldValues } : undefined,
  });
  const stamp = new Date().toISOString().slice(0, 10);
  const safe = (project.code || "schedule").replace(/[^A-Za-z0-9_-]/g, "");
  return {
    ok: true as const,
    xml,
    filename: `${safe}-${stamp}.xml`,
    staysInPmTu: [...EXPORT_STAYS_IN_PMTU],
    // Will Microsoft Project open it cleanly? (1.34) Checked on the file as downloaded.
    projectCheck: checkExportForProject(xml),
  };
}

/** MSPDI via Node, then MPXJ UniversalProjectWriter → XER (one extra export path). */
export async function exportScheduleXerAction(projectId: string) {
  const session = await requireSession();
  await requirePermission(session, "schedule.view", { projectId: projectId });
  const project = getProject(projectId);
  if (!project || project.org_id !== session.org_id) {
    return { ok: false as const, error: "Project not found." };
  }
  const xmlRes = await exportScheduleXmlAction(projectId);
  if (!xmlRes.ok) return xmlRes;
  if (!mppSidecarStatus().ready) {
    return { ok: false as const, error: mppRefuseMessage("export") };
  }
  const converted = convertMspdiToFormat(xmlRes.xml, "xer");
  if (!converted.ok) return converted;
  const stamp = new Date().toISOString().slice(0, 10);
  const safe = (project.code || "schedule").replace(/[^A-Za-z0-9_-]/g, "");
  return {
    ok: true as const,
    xer: converted.bytes.toString("utf8"),
    filename: `${safe}-${stamp}.xer`,
    staysInPmTu: [...EXPORT_STAYS_IN_PMTU],
  };
}

export async function scheduleImportStateAction(projectId: string) {
  const session = await requireSession();
  await requirePermission(session, "schedule.view", { projectId: projectId });
  const last = lastImportBatch(projectId);
  return {
    lastImport: last
      ? {
          id: last.id,
          filename: last.filename,
          created_at: last.created_at,
          created_count: last.task_ids.length,
          created_by_name: last.created_by_name,
        }
      : null,
    calendars: listCalendars(projectId),
    resources: listResources(projectId),
    assignments: listAssignments(projectId),
    workCalendar: projectWorkCalendar(projectId) as WorkCalendar | null,
    updates: importUpdateInfo(projectId),
  };
}

/**
 * What the import wizard needs for a schedule update (1.49.0): tasks that
 * came from a schedule file (Match is the default then), who keeps progress
 * (null = not chosen yet), and the next update number.
 */
export type ImportUpdateInfo = {
  importedTasks: number;
  progressFrom: "file" | "app" | null;
  nextUpdateNo: number;
};

function importUpdateInfo(projectId: string): ImportUpdateInfo {
  let importedTasks = 0;
  for (const t of listTasks(projectId)) if (t.import_uid) importedTasks += 1;
  const saved = getProject(projectId)?.import_progress_from;
  return {
    importedTasks,
    progressFrom: saved === "file" || saved === "app" ? saved : null,
    nextUpdateNo: nextImportUpdateNo(projectId),
  };
}

export async function updateScheduleCalendarAction(input: {
  calendarId: string;
  name?: string;
  is_project_calendar?: boolean;
  weekdays?: { day: number; working: boolean }[];
  exceptions?: { date: string; name: string; working: boolean }[];
}) {
  const session = await requireSession();
  await requirePermission(session, "schedule.manage", { projectId: getCalendar(input.calendarId)?.project_id });
  // Automatic tasks keep their working days across a change of working days (1.25).
  const calBefore = getCalendar(input.calendarId);
  const kept =
    calBefore?.project_id && (input.weekdays || input.exceptions)
      ? (await import("@/modules/schedule/auto-reschedule")).durationsOnCalendar(calBefore.project_id, calBefore.id)
      : null;
  const row = updateCalendar(input.calendarId, {
    name: input.name,
    is_project_calendar: input.is_project_calendar,
    weekdays: input.weekdays,
    exceptions: input.exceptions,
  });
  if (!row) return { ok: false as const, error: "Calendar not found." };
  // Automatic tasks on it follow its new working days (1.23).
  if (row.project_id && (input.weekdays || input.exceptions || input.is_project_calendar)) {
    // Loaded here: it writes dates (server-only), and the import tests load this file.
    const { rescheduleProject } = await import("@/modules/schedule/auto-reschedule");
    const auto = await rescheduleProject(row.project_id, `the calendar '${row.name}' changed`, {
      session,
      ...(kept ?? {}),
    });
    if (auto.moved.length) await flushPersistence(null);
  }
  return { ok: true as const, calendar: row };
}

const RESOURCE_FIELDS = [
  "name",
  "type",
  "user_id",
  "calendar_id",
  "max_units",
  "standard_rate",
  "unit_label",
  "cost_per_use",
  "cost_code_id",
  "max_overtime_week",
] as const;

/**
 * Links on a resource must point inside the same org / project. Returns an
 * error message, or null when every link is fine.
 */
function resourceLinkError(
  session: { org_id: string },
  projectId: string,
  patch: ScheduleResourcePatch
): string | null {
  if (patch.calendar_id) {
    const cal = getCalendar(patch.calendar_id);
    if (!cal || cal.project_id !== projectId) {
      return "That calendar is not on this project.";
    }
  }
  if (patch.user_id) {
    const user = listLocalUsers().find((u) => u.id === patch.user_id);
    if (!user || user.org_id !== session.org_id) {
      return "That person is not in your directory.";
    }
  }
  if (patch.cost_code_id) {
    const code = getCostCode(patch.cost_code_id);
    if (!code || code.org_id !== session.org_id) {
      return "That cost code does not exist.";
    }
  }
  return null;
}

/** Work-only and material-only fields are cleared when the type changes. */
function normalizeResourcePatch(
  patch: ScheduleResourcePatch,
  type: ScheduleResource["type"]
): ScheduleResourcePatch {
  const out: ScheduleResourcePatch = { ...patch };
  if (type !== "work") {
    if ("user_id" in out || patch.type) out.user_id = null;
    if ("max_units" in out || patch.type) out.max_units = null;
    if ("max_overtime_week" in out || patch.type) out.max_overtime_week = null;
  }
  if (type !== "material" && ("unit_label" in out || patch.type)) {
    out.unit_label = null;
  }
  if (out.unit_label === "") out.unit_label = null;
  return out;
}

/** Cost codes for the resource editor's picker (this org only). */
export async function scheduleResourceOptionsAction(projectId: string) {
  const session = await requireSession();
  await requirePermission(session, "schedule.view", { projectId });
  return {
    costCodes: listCostCodes()
      .filter((c) => c.org_id === session.org_id)
      .map((c) => ({ id: c.id, code: c.code, name: c.name }))
      .sort((a, b) => a.code.localeCompare(b.code)),
  };
}

function rateAuditRow(r: RateInput) {
  return {
    effective_from: r.effective_from,
    standard_rate: r.standard_rate,
    overtime_rate: r.overtime_rate ?? null,
  };
}

/**
 * A resource's rate table for the editor. A resource with a rate and no
 * table yet shows that rate as its one row ("from the start").
 */
export async function resourceRatesAction(resourceId: string) {
  const session = await requireSession();
  const row = getResource(resourceId);
  if (!row || (row.org_id && row.org_id !== session.org_id)) {
    return { ok: false as const, error: "Resource not found." };
  }
  const project = getProject(row.project_id);
  if (!project || project.org_id !== session.org_id) {
    return { ok: false as const, error: "Resource not found." };
  }
  await requirePermission(session, "schedule.view", { projectId: row.project_id });
  return {
    ok: true as const,
    rates: effectiveRateRows(row).map(rateAuditRow),
    /** Tables B–E that have rates (1.40). */
    otherRates: Object.fromEntries(
      OTHER_RATE_TABLES.map((t) => [t, effectiveRateRows(row, t).map(rateAuditRow)] as const).filter(([, rows]) => rows.length)
    ) as Partial<Record<(typeof OTHER_RATE_TABLES)[number], ReturnType<typeof rateAuditRow>[]>>,
    availability: row.availability ?? [],
    today: tzDateIso(),
  };
}

const OTHER_RATE_TABLES = ["B", "C", "D", "E"] as const;

/**
 * Save the tables B–E given (1.40); a cost resource has none. Returns the
 * tables that changed, with their rows before and after, for the audit.
 */
function saveOtherRateTables(
  row: ScheduleResource,
  given: Partial<Record<(typeof OTHER_RATE_TABLES)[number], RateInput[]>> | undefined,
  type: ScheduleResource["type"],
  today: string
) {
  const before: Record<string, ReturnType<typeof rateAuditRow>[]> = {};
  const after: Record<string, ReturnType<typeof rateAuditRow>[]> = {};
  for (const t of OTHER_RATE_TABLES) {
    const was = effectiveRateRows(row, t);
    const next = type === "cost" ? [] : given?.[t] ? normalizeRateRows(given[t]!) : null;
    if (next == null || sameRateRows(next, was)) continue;
    setResourceRates(row, next, today, t);
    before[t] = was.map(rateAuditRow);
    after[t] = next.map(rateAuditRow);
  }
  return Object.keys(after).length ? { before, after } : null;
}

/** Units over time as saved (1.40): work resources only; none = Max units for all time. */
function nextAvailability(given: unknown, type: ScheduleResource["type"]): AvailabilityPeriod[] | null {
  if (type !== "work") return null;
  const periods = parseAvailability(given ?? []);
  return periods.length ? periods : null;
}

/** Add a person, crew, material or cost resource to a project's schedule. */
export async function createScheduleResourceAction(
  input: z.input<typeof createResourceSchema>
) {
  const session = await requireSession();
  const parsed = createResourceSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false as const,
      error: parsed.error.issues[0]?.message ?? "Invalid resource.",
    };
  }
  const { projectId, rates: rateRows, other_rates: otherRates, availability, ...fields } = parsed.data;
  const project = getProject(projectId);
  if (!project || project.org_id !== session.org_id) {
    return { ok: false as const, error: "Project not found." };
  }
  await requirePermission(session, "schedule.edit", {
    projectId,
    entityType: "schedule_resource",
  });
  const today = tzDateIso();
  // Cost resources carry no rate. Otherwise the table, else the single rate.
  const rates: RateInput[] =
    fields.type === "cost"
      ? []
      : rateRows
        ? normalizeRateRows(rateRows)
        : fields.standard_rate != null
          ? [{ effective_from: null, standard_rate: fields.standard_rate, overtime_rate: null }]
          : [];
  if (rateRows) fields.standard_rate = currentStandardRate(rates, today);
  if (fields.type === "cost") fields.standard_rate = null;
  const patch = normalizeResourcePatch(fields, fields.type);
  const linkError = resourceLinkError(session, projectId, patch);
  if (linkError) return { ok: false as const, error: linkError };
  const row = addResource({
    id: crypto.randomUUID(),
    org_id: session.org_id,
    project_id: projectId,
    msp_uid: null,
    name: fields.name,
    type: fields.type,
    user_id: patch.user_id ?? null,
    calendar_id: patch.calendar_id ?? null,
    max_units: patch.max_units ?? (fields.type === "work" ? 1 : null),
    standard_rate: patch.standard_rate ?? null,
    unit_label: patch.unit_label ?? null,
    cost_per_use: patch.cost_per_use ?? null,
    cost_code_id: patch.cost_code_id ?? null,
    ...(patch.max_overtime_week != null ? { max_overtime_week: patch.max_overtime_week } : {}),
    ...(nextAvailability(availability, fields.type) ? { availability: nextAvailability(availability, fields.type) } : {}),
  });
  const saved = rates.length ? setResourceRates(row, rates, today).after : [];
  const others = saveOtherRateTables(row, otherRates, fields.type, today);
  await logAudit({
    session,
    org_id: session.org_id,
    action: "create",
    entity_type: "schedule_resource",
    entity_id: row.id,
    entity_label: row.name,
    project_id: projectId,
    after_data: { ...row, rates: saved.map(rateAuditRow), ...(others ? { other_rates: others.after } : {}) },
    changed_fields: [
      ...RESOURCE_FIELDS.filter((k) => row[k] != null),
      ...(row.availability ? ["availability"] : []),
      ...(saved.length ? ["rates"] : []),
      ...Object.keys(others?.after ?? {}).map((t) => `rates_${t}`),
    ],
  });
  await flushPersistence(null);
  revalidatePath(`/projects/${projectId}/schedule`);
  return { ok: true as const, resource: { ...row } };
}

/** Edit any of a resource's fields; fields left out stay as they are. */
export async function updateScheduleResourceAction(
  input: z.input<typeof updateResourceSchema>
) {
  const session = await requireSession();
  const parsed = updateResourceSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false as const,
      error: parsed.error.issues[0]?.message ?? "Invalid resource.",
    };
  }
  const { resourceId, rates: rateRows, other_rates: otherRates, availability, ...fields } = parsed.data;
  const current = getResource(resourceId);
  if (!current || (current.org_id && current.org_id !== session.org_id)) {
    return { ok: false as const, error: "Resource not found." };
  }
  const project = getProject(current.project_id);
  if (!project || project.org_id !== session.org_id) {
    return { ok: false as const, error: "Resource not found." };
  }
  await requirePermission(session, "schedule.edit", {
    projectId: current.project_id,
    entityType: "schedule_resource",
    entityId: current.id,
  });
  const type = fields.type ?? current.type;
  const today = tzDateIso();
  const beforeRates = effectiveRateRows(current);
  // What the rate table should become: cleared for cost resources, the table
  // given, or (a lone "Rate" edit) the row in force today changed.
  let nextRates: RateInput[] | null = null;
  if (type === "cost") {
    if (beforeRates.length || listResourceRates(current.id).length) nextRates = [];
    fields.standard_rate = null;
  } else if (rateRows) {
    nextRates = normalizeRateRows(rateRows);
    fields.standard_rate = currentStandardRate(nextRates, today);
  }
  const ratesChange =
    nextRates != null && !sameRateRows(nextRates, beforeRates);
  const patch = normalizeResourcePatch(fields, type);
  const linkError = resourceLinkError(session, current.project_id, patch);
  if (linkError) return { ok: false as const, error: linkError };
  const before = { ...current };
  const changed: string[] = RESOURCE_FIELDS.filter(
    (k) => patch[k] !== undefined && (patch[k] ?? null) !== (before[k] ?? null)
  );
  // Units over time (1.40): given, or cleared when the resource stops being work.
  if (availability !== undefined || (type !== "work" && current.availability?.length)) {
    const next = nextAvailability(availability ?? current.availability ?? [], type);
    if (JSON.stringify(next ?? []) !== JSON.stringify(current.availability ?? [])) {
      patch.availability = next;
      changed.push("availability");
    }
  }
  const otherBefore = Object.fromEntries(
    OTHER_RATE_TABLES.map((t) => [t, effectiveRateRows(current, t)] as const)
  );
  const othersChange = OTHER_RATE_TABLES.some((t) => {
    const next = type === "cost" ? [] : otherRates?.[t] ? normalizeRateRows(otherRates[t]!) : null;
    return next != null && !sameRateRows(next, otherBefore[t]!);
  });
  if (othersChange) changed.push("other_rates");
  const rateOnly =
    nextRates == null && changed.includes("standard_rate") && type !== "cost";
  if (ratesChange || rateOnly) changed.push("rates");
  if (!changed.length) return { ok: true as const, resource: before };
  const row = updateResource(resourceId, patch);
  if (!row) return { ok: false as const, error: "Resource not found." };
  const rates = ratesChange
    ? setResourceRates(row, nextRates!, today)
    : rateOnly
      ? setRateInForce({ ...before }, row.standard_rate ?? null, today)
      : null;
  const others = othersChange ? saveOtherRateTables(row, otherRates, type, today) : null;
  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "schedule_resource",
    entity_id: row.id,
    entity_label: row.name,
    project_id: row.project_id,
    before_data: {
      ...before,
      ...(rates ? { rates: beforeRates.map(rateAuditRow) } : {}),
      ...(others ? { other_rates: others.before } : {}),
    },
    after_data: {
      ...row,
      ...(rates ? { rates: rates.after.map(rateAuditRow) } : {}),
      ...(others ? { other_rates: others.after } : {}),
    },
    changed_fields: changed,
  });
  await flushPersistence(null);
  revalidatePath(`/projects/${row.project_id}/schedule`);
  return { ok: true as const, resource: { ...row } };
}

const EFFORT_FIELDS = [
  "effort_type",
  "effort_driven",
  "work_hours",
  "production_rate",
] as const;

/**
 * Replace a task's resource assignments (units + hours) and, optionally, its
 * effort settings. Dates are not changed here: the drawer moves them first
 * through the audited changeTaskDatesAction.
 */
export async function setTaskAssignmentsAction(input: {
  taskId: string;
  rows: {
    resource_id: string;
    units: number;
    work_hours?: number | null;
    overtime_hours?: number | null;
    rate_table?: "A" | "B" | "C" | "D" | "E" | null;
  }[];
  effort?: TaskEffortFields;
  /** When given, refuse if the task changed since the editor loaded it. */
  version?: number;
}) {
  const session = await requireSession();
  const parsed = setTaskAssignmentsSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false as const,
      error: parsed.error.issues[0]?.message ?? "Invalid assignments.",
    };
  }
  const { taskId, rows, effort, version } = parsed.data;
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
  const { getTask } = await import("@/modules/tasks/store");
  const task = getTask(taskId);
  if (!task) return { ok: false as const, error: "Task not found." };
  await requirePermission(session, "tasks.edit", {
    projectId: task.project_id,
    entityType: "task",
    entityId: task.id,
  });
  const projectResources = listResources(task.project_id);
  const byId = new Map(projectResources.map((r) => [r.id, r]));
  if (rows.some((r) => !byId.has(r.resource_id))) {
    return {
      ok: false as const,
      error: "That resource is not on this project.",
    };
  }
  // Overtime and a rate table other than A (1.40) show in the audit only when
  // set, so rows stay as they were without them.
  const withOt = (a: { overtime_hours?: number | null; rate_table?: string | null }) => ({
    ...(a.overtime_hours ? { overtime_hours: a.overtime_hours } : {}),
    ...(a.rate_table && a.rate_table !== "A" ? { rate_table: a.rate_table } : {}),
  });
  const beforeRows = listAssignments(task.project_id, task.id).map((a) => ({
    resource_id: a.resource_id,
    units: a.units,
    work_hours: a.work_hours ?? null,
    ...withOt(a),
  }));
  const beforeEffort = Object.fromEntries(
    EFFORT_FIELDS.map((k) => [k, task[k] ?? null])
  );
  const first = rows[0] ? byId.get(rows[0].resource_id) : null;
  const result = updateTask(
    task.id,
    {
      assignee_name: first ? first.name : null,
      assignee_id: first ? first.user_id : null,
      ...(effort ?? {}),
    },
    version,
    { actor: { id: session.sub, name: session.full_name } }
  );
  if (!result.ok) {
    return {
      ok: false as const,
      error:
        result.error === "conflict"
          ? "Someone else changed this task. Reload it and try again."
          : "Task not found.",
      task: result.task,
    };
  }
  const created = setTaskAssignments(task.project_id, task.id, rows);
  const afterEffort = Object.fromEntries(
    EFFORT_FIELDS.map((k) => [k, result.task[k] ?? null])
  );
  const changed = [
    ...(JSON.stringify(beforeRows) !==
    JSON.stringify(
      created.map((a) => ({
        resource_id: a.resource_id,
        units: a.units,
        work_hours: a.work_hours ?? null,
        ...withOt(a),
      }))
    )
      ? ["assignments"]
      : []),
    ...EFFORT_FIELDS.filter((k) => beforeEffort[k] !== afterEffort[k]),
  ];
  await logAudit({
    session,
    org_id: session.org_id,
    action: "resources_changed",
    entity_type: "task",
    entity_id: task.id,
    entity_label: task.title,
    project_id: task.project_id,
    before_data: { assignments: beforeRows, ...beforeEffort },
    after_data: {
      assignments: created.map((a) => ({
        resource_id: a.resource_id,
        resource_name: byId.get(a.resource_id)?.name ?? null,
        units: a.units,
        work_hours: a.work_hours ?? null,
        ...withOt(a),
      })),
      ...afterEffort,
    },
    changed_fields: changed,
  });
  await flushPersistence(null);
  return { ok: true as const, assignments: created, task: result.task };
}

export async function setTaskParentAction(input: {
  taskId: string;
  version: number;
  parentId: string | null;
}) {
  const session = await requireSession();
  await reloadSqlCollections(new Set(["tasks", "projects"]));
  const { getTask } = await import("@/modules/tasks/store");
  const task = getTask(input.taskId);
  if (!task) return { ok: false as const, error: "Task not found." };
  await requirePermission(session, "tasks.edit", {
    projectId: task.project_id,
    entityType: "task",
    entityId: task.id,
  });
  if (wouldNestUnderDescendant(task.id, input.parentId)) {
    return {
      ok: false as const,
      error: "A task cannot be nested under itself or a child.",
    };
  }
  if (input.parentId) {
    const parent = getTask(input.parentId);
    if (!parent || parent.project_id !== task.project_id) {
      return {
        ok: false as const,
        error: "Parent must be a task in this project.",
      };
    }
  }
  const project = getProject(task.project_id);
  const result = reparentTask(task.id, input.parentId, input.version, {
    autoWbs: autoWbsNumberingEnabled(project),
  });
  if (!result.ok) return { ok: false as const, error: result.error };
  await flushPersistence(null);
  revalidatePath(`/projects/${result.task.project_id}/tasks`);
  revalidatePath(`/projects/${result.task.project_id}/schedule`);
  return { ok: true as const, task: result.task };
}

/** Import history for the Schedule page (loaded when the panel opens). */
export async function importHistoryAction(projectId: string) {
  const session = await requireSession();
  await requirePermission(session, "schedule.view");
  if (!canViewProject(session, projectId)) return [];
  await preparePgRequest(null);
  return listImportBatches(projectId)
    .slice()
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 25)
    .map((b) => ({
      id: b.id,
      created_at: b.created_at,
      created_by_name: b.created_by_name,
      filename: b.filename,
      format: b.format,
      mode: b.mode ?? "append",
      undone_at: b.undone_at,
      created_count: b.task_ids.length,
      summary: parseChangeSummary(b.change_summary),
      data_date: b.data_date ?? null,
      update_no: b.update_no ?? null,
      progress_from: b.progress_from ?? null,
      checks: importCheckLine(parseUpdateReview(b.update_review)),
    }));
}

/** One import's full review (1.50.0): loaded when its row in Import history is opened. */
export async function importReviewAction(projectId: string, batchId: string) {
  const session = await requireSession();
  await requirePermission(session, "schedule.view");
  if (!canViewProject(session, projectId)) return null;
  await preparePgRequest(null);
  const b = listImportBatches(projectId).find((x) => x.id === batchId);
  return b ? parseUpdateReview(b.update_review) : null;
}
