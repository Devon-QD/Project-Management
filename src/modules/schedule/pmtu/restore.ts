import { parseAvailability, rateTableOf, type RateTable } from "@/lib/schedule/availability";
import { snapshotForChange, summarizeImportChange } from "@/modules/schedule/import/change-summary";
import { listLocalUsers } from "@/lib/auth/local-users";
import { mentionsToPlain } from "@/lib/mentions/tokens";
import { isContour } from "@/lib/schedule/contours";
import { scheduleDateSpan } from "@/lib/schedule/progress";
import { getCostCode } from "@/modules/budget/store";
import {
  createHandoverNote,
  listProjectHandoverNotes,
  relinkHandoverTasks,
} from "@/modules/handover/store";
import {
  addBaselineSnapshot,
  createBaseline,
  type BaselineTask,
} from "@/modules/schedule/baselines";
import {
  createProjectFromWizard,
  getProject,
  renameProject,
  setProjectDates,
  type Project,
} from "@/modules/projects/store";
import {
  addAssignment,
  setAssignmentDays,
  addCalendar,
  addImportBatch,
  addResource,
  listAssignments,
  listCalendars,
  listResources,
  removeAssignments,
  seedResourceRates,
  removeCalendars,
  removeResources,
  type ScheduleCalendar,
  type ScheduleResource,
} from "@/modules/schedule/import/store";
import { REPLACE_CONFIRM_TEXT } from "@/modules/schedule/import/types";
import {
  pmtuActivitySchema,
  pmtuHandoverSchema,
  pmtuMeetingNotesSchema,
  pmtuAssignmentsArraySchema,
  pmtuBaselinesArraySchema,
  pmtuCalendarsArraySchema,
  pmtuFilesIndexSchema,
  pmtuProjectSchema,
  pmtuResourcesArraySchema,
  pmtuTasksArraySchema,
  pmtuViewsArraySchema,
} from "@/modules/schedule/pmtu/schemas";
import { parseViewSettings, remapResourceFilter } from "@/modules/schedule/view-settings";
import {
  createScheduleView,
  listProjectViews,
  updateScheduleView,
  viewNameTaken,
} from "@/modules/schedule/views-store";
import { readPmtuJson, unpackPmtu } from "@/modules/schedule/pmtu/unpack";
import { patternFromRow, recurrenceProblem } from "@/lib/schedule/recurrence";
import { createRecurrence, pruneOrphanRecurrences } from "@/modules/schedule/recurrence-store";
import { addInputRequest } from "@/modules/input-requests/store";
import { lineTaskIds, remapTaskMarkers } from "@/modules/notes/action-items";
import { setTaskSegments } from "@/modules/schedule/segments-store";
import {
  addNoteTaskLink,
  createMeetingNote,
  listMeetingNotes,
  updateMeetingNote,
} from "@/modules/notes/store";
import {
  addComment,
  addStatusUpdate,
  createTask,
  forceSoftDeleteImportedTask,
  listTasks,
  openEpisode,
  patchEpisode,
  setCommentPinned,
  setTaskDependencies,
  updateTask,
  type Task,
  type TaskDependency,
  type TaskPriority,
  type TaskStatus,
} from "@/modules/tasks/store";

export type PmtuRestoreMode = "create" | "update";

export type PmtuRestoreResult = {
  project: Project;
  created: number;
  calendars: number;
  resources: number;
  assignments: number;
  baselines: number;
  /** Saved Gantt views added or refreshed (1.8.0+ packages). */
  views: number;
  /** Task comments and replies (1.11.0+ packages). */
  comments: number;
  /** Status pulses (1.11.0+ packages). */
  statusUpdates: number;
  /** At risk / Blocked episodes (1.46.0+ packages). */
  riskEpisodes: number;
  /** Input requests (1.12.0+ packages). */
  inputRequests: number;
  /** Handover notes added (1.13.0+ packages). */
  handoverNotes: number;
  /** Meeting notes added or re-linked (1.14.0+ packages). */
  notes: number;
  replaced: number;
  warnings: string[];
  batchId: string;
};

function matchUser(orgId: string, name: string | null | undefined) {
  const n = (name ?? "").trim().toLowerCase();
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

function asStatus(v: string): TaskStatus {
  const allowed: TaskStatus[] = [
    "todo",
    "in_progress",
    "blocked",
    "done",
    "cancelled",
    "na",
  ];
  return (allowed.includes(v as TaskStatus) ? v : "todo") as TaskStatus;
}

function asPriority(v: string): TaskPriority {
  const allowed: TaskPriority[] = ["low", "medium", "high", "critical"];
  return (allowed.includes(v as TaskPriority) ? v : "medium") as TaskPriority;
}

function topoTasks<T extends { id: string; parent_id: string | null }>(
  rows: T[]
): T[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const seen = new Set<string>();
  const out: T[] = [];
  function visit(id: string) {
    if (seen.has(id)) return;
    seen.add(id);
    const row = byId.get(id);
    if (!row) return;
    if (row.parent_id && byId.has(row.parent_id)) visit(row.parent_id);
    out.push(row);
  }
  for (const r of rows) visit(r.id);
  return out;
}

/**
 * Create a new project or replace the schedule on an existing project
 * from a validated `.pmtu` package. Always rebinds org_id to the session org.
 */
export function restorePmtuPackage(input: {
  archive: Uint8Array;
  org_id: string;
  actor: { id: string; name: string };
  mode: PmtuRestoreMode;
  projectId?: string;
  replaceConfirm?: string;
  filename?: string;
}): PmtuRestoreResult {
  let tasksBefore: ReturnType<typeof snapshotForChange> = [];
  const unpacked = unpackPmtu(input.archive);
  const meta = readPmtuJson(
    unpacked,
    "schedule/project.json",
    pmtuProjectSchema
  );
  const tasksIn = readPmtuJson(
    unpacked,
    "schedule/tasks.json",
    pmtuTasksArraySchema
  );
  const calendarsIn = readPmtuJson(
    unpacked,
    "schedule/calendars.json",
    pmtuCalendarsArraySchema
  );
  const resourcesIn = readPmtuJson(
    unpacked,
    "schedule/resources.json",
    pmtuResourcesArraySchema
  );
  const assignmentsIn = readPmtuJson(
    unpacked,
    "schedule/assignments.json",
    pmtuAssignmentsArraySchema
  );
  const baselinesIn = readPmtuJson(
    unpacked,
    "schedule/baselines.json",
    pmtuBaselinesArraySchema
  );
  // Optional: packages from before 1.8.0 have no saved views.
  const viewsIn = unpacked.files.has("schedule/views.json")
    ? readPmtuJson(unpacked, "schedule/views.json", pmtuViewsArraySchema)
    : [];
  // Optional: packages from before 1.11.0 have no comments or pulses.
  const activityIn = unpacked.files.has("schedule/activity.json")
    ? readPmtuJson(unpacked, "schedule/activity.json", pmtuActivitySchema)
    : { comments: [], statusUpdates: [], inputRequests: [], riskEpisodes: [] };
  // Optional: packages from before 1.13.0 have no handover notes.
  const handoverIn = unpacked.files.has("schedule/handover.json")
    ? readPmtuJson(unpacked, "schedule/handover.json", pmtuHandoverSchema)
    : { notes: [] };
  // Optional: packages from before 1.14.0 have no meeting notes.
  const notesIn = unpacked.files.has("notes/meeting-notes.json")
    ? readPmtuJson(unpacked, "notes/meeting-notes.json", pmtuMeetingNotesSchema)
    : [];
  readPmtuJson(unpacked, "files/index.json", pmtuFilesIndexSchema);

  const warnings: string[] = [];
  const filename = input.filename ?? "restore.pmtu";

  let project: Project;
  let replaced = 0;

  if (input.mode === "create") {
    const created = createProjectFromWizard({
      org_id: input.org_id,
      name: meta.name,
      code: meta.code || undefined,
      description: meta.description,
      start_date: meta.start_date,
      end_date: meta.end_date,
      procurement_enabled: meta.procurement_enabled,
      custom_fields: meta.custom_fields,
      site_address: meta.site_address ?? null,
      site_lat: meta.site_lat ?? null,
      site_lng: meta.site_lng ?? null,
      creator: input.actor,
      template_id: null,
    });
    project = created.project;
    project.procurement_on_schedule = meta.procurement_on_schedule;
    project.auto_wbs_numbering = meta.auto_wbs_numbering;
    if (meta.default_schedule_mode === "auto") project.default_schedule_mode = "auto";
    if (meta.part_day_scheduling) project.part_day_scheduling = true;
    if (meta.status_date) project.status_date = meta.status_date;
    project.health = meta.health;
  } else {
    if (!input.projectId) {
      throw new Error("projectId is required for update restore.");
    }
    if (input.replaceConfirm !== REPLACE_CONFIRM_TEXT) {
      throw new Error(
        `Restore into existing project requires typing ${REPLACE_CONFIRM_TEXT}.`
      );
    }
    const existing = getProject(input.projectId);
    if (!existing || existing.org_id !== input.org_id) {
      throw new Error("Project not found.");
    }
    project = existing;
    renameProject(project.id, meta.name);
    setProjectDates(project.id, {
      start_date: meta.start_date,
      end_date: meta.end_date,
    });

    const live = listTasks(project.id);
    tasksBefore = snapshotForChange(live);
    if (live.length) {
      createBaseline(
        project.id,
        `Pre-pmtu-restore · ${filename}`,
        live
      );
    }
    for (const t of live) {
      if (!isReplaceable(t)) {
        warnings.push(`Kept ${t.title} (contract / locked) during restore.`);
        continue;
      }
      const res = forceSoftDeleteImportedTask(t.id);
      if (res.ok) replaced += 1;
    }

    const calIds = listCalendars(project.id).map((c) => c.id);
    const resIds = listResources(project.id).map((r) => r.id);
    const asgIds = listAssignments(project.id).map((a) => a.id);
    removeAssignments(asgIds);
    removeResources(resIds);
    removeCalendars(calIds);
  }

  const project_id = project.id;
  const org_id = input.org_id;
  const idMap = new Map<string, string>();
  const calMap = new Map<string, string>();
  const resMap = new Map<string, string>();

  let calendars = 0;
  for (const c of calendarsIn) {
    const id = crypto.randomUUID();
    calMap.set(c.id, id);
    const row: ScheduleCalendar = {
      id,
      org_id,
      project_id,
      msp_uid: c.msp_uid,
      name: c.name,
      is_project_calendar: c.is_project_calendar,
      hours_per_day: c.hours_per_day,
      weekdays: c.weekdays,
      exceptions: c.exceptions.map((e) => ({
        date: e.date,
        name: e.name,
        working: e.working,
        ...(e.times?.length ? { times: e.times } : {}),
      })),
      ...(c.working_times ? { working_times: c.working_times } : {}),
    };
    addCalendar(row);
    calendars += 1;
  }

  let resources = 0;
  for (const r of resourcesIn) {
    const id = crypto.randomUUID();
    resMap.set(r.id, id);
    const row: ScheduleResource = {
      id,
      org_id,
      project_id,
      msp_uid: r.msp_uid,
      name: r.name,
      type: r.type,
      user_id: null,
      calendar_id: r.calendar_id ? (calMap.get(r.calendar_id) ?? null) : null,
      max_units: r.max_units ?? null,
      standard_rate: r.standard_rate ?? null,
      unit_label: r.unit_label ?? null,
      cost_per_use: r.cost_per_use ?? null,
      cost_code_id:
        r.cost_code_id && getCostCode(r.cost_code_id)?.org_id === org_id
          ? r.cost_code_id
          : null,
      ...(r.type === "work" && r.max_overtime_week != null ? { max_overtime_week: r.max_overtime_week } : {}),
      ...(r.type === "work" && r.availability?.length ? { availability: parseAvailability(r.availability) } : {}),
    };
    addResource(row);
    // Packages from before 1.7.0 have no table: the standard rate is the first row.
    // Tables B–E (1.40) go in by their letter.
    const byTable = new Map<RateTable, NonNullable<typeof r.rates>>();
    for (const x of r.rates ?? []) {
      const t = rateTableOf(x.rate_table);
      byTable.set(t, [...(byTable.get(t) ?? []), x]);
    }
    seedResourceRates(row, byTable.get("A"));
    if (r.type !== "cost") {
      for (const [t, rows] of byTable) if (t !== "A") seedResourceRates(row, rows, t);
    }
    resources += 1;
  }

  let created = 0;
  const ordered = topoTasks(tasksIn);
  for (const t of ordered) {
    const parentId = t.parent_id ? (idMap.get(t.parent_id) ?? null) : null;
    if (t.parent_id && !parentId) {
      warnings.push(`Task "${t.title}" parent missing; placed at root.`);
    }
    const user = matchUser(org_id, t.assignee_name);
    const deps: TaskDependency[] = [];
    const row = createTask({
      org_id,
      project_id,
      title: t.title,
      description: t.description,
      status: asStatus(t.status),
      priority: asPriority(t.priority),
      parent_id: parentId,
      start_date: t.start_date,
      end_date: t.end_date,
      progress: t.progress,
      at_risk: t.at_risk === true,
      assignee_id: user?.id ?? null,
      assignee_name: user?.full_name ?? t.assignee_name ?? null,
      baseline_start: t.baseline_start ?? null,
      baseline_due: t.baseline_due ?? null,
      wbs_code: t.wbs_code ?? null,
      auto_wbs: false,
      milestone: t.milestone ?? false,
      calendar_id: t.calendar_id ? (calMap.get(t.calendar_id) ?? null) : null,
      constraint_type: t.constraint_type ?? "ASAP",
      constraint_date: t.constraint_date ?? null,
      deadline: t.deadline ?? null,
      schedule_mode: t.schedule_mode ?? null,
      leveling_delay: t.leveling_delay ?? null,
      level_priority: t.level_priority ?? null,
      inactive: t.inactive ?? null,
      elapsed_duration: t.elapsed_duration ?? null,
      start_time: t.start_time ?? null,
      end_time: t.end_time ?? null,
      actual_start_time: t.actual_start_time ?? null,
      actual_finish_time: t.actual_finish_time ?? null,
      cost_amount: t.cost_amount ?? null,
      custom_fields: t.custom_fields ?? {},
      actual_start: t.actual_start ?? null,
      actual_finish: t.actual_finish ?? null,
      import_uid: t.import_uid ?? null,
      effort_type: t.effort_type ?? undefined,
      effort_driven: t.effort_driven ?? undefined,
      work_hours: t.work_hours ?? null,
      production_rate: t.production_rate ?? null,
      cost_code_id:
        t.cost_code_id && getCostCode(t.cost_code_id)?.org_id === org_id
          ? t.cost_code_id
          : null,
      dependencies: deps,
    });
    idMap.set(t.id, row.id);
    // A split task's pieces (packages from before 1.19.0 have none).
    if (t.segments && t.segments.length >= 2) setTaskSegments(row, t.segments);
    created += 1;
  }

  // Second pass: dependencies (preds must exist).
  for (const t of tasksIn) {
    const newId = idMap.get(t.id);
    if (!newId) continue;
    const deps: TaskDependency[] = [];
    for (const d of t.dependencies ?? []) {
      const pred = idMap.get(d.depends_on_task_id);
      if (!pred) {
        warnings.push(
          `Dropped dependency on missing predecessor for "${t.title}".`
        );
        continue;
      }
      deps.push({
        depends_on_task_id: pred,
        type: d.type ?? "FS",
        lag_days: d.lag_days ?? 0,
        ...(d.lag_unit === "h" ? { lag_unit: "h" as const, lag_hours: d.lag_hours ?? null } : {}),
      });
    }
    if (deps.length) {
      setTaskDependencies(newId, deps);
    }
  }

  // Recurring tasks (1.18+): each series on its summary, then its occurrences.
  const seriesBySummary = new Map<string, string>();
  let recurrences = 0;
  for (const t of tasksIn) {
    const summaryId = t.recurrence ? idMap.get(t.id) : undefined;
    if (!t.recurrence || !summaryId) continue;
    const { resource_ids, ...row } = t.recurrence;
    const pattern = patternFromRow(row);
    const problem = recurrenceProblem(pattern);
    if (problem) {
      warnings.push(`“${t.title}” kept its occurrences but not its repeat pattern: ${problem}`);
      continue;
    }
    const rec = createRecurrence({
      org_id,
      project_id,
      summary_task_id: summaryId,
      pattern,
      resource_ids: resource_ids.map((id) => resMap.get(id)).filter((id): id is string => Boolean(id)),
      actor: input.actor,
    });
    updateTask(summaryId, { recurrence_id: rec.id, occurrence_index: null });
    seriesBySummary.set(t.id, rec.id);
    recurrences += 1;
  }
  for (const t of tasksIn) {
    const recId = t.occurrence_of ? seriesBySummary.get(t.occurrence_of) : undefined;
    const taskId = idMap.get(t.id);
    if (!recId || !taskId || t.occurrence_index == null) continue;
    updateTask(taskId, { recurrence_id: recId, occurrence_index: t.occurrence_index });
  }
  if (recurrences) pruneOrphanRecurrences(project_id);

  let assignments = 0;
  for (const a of assignmentsIn) {
    const taskId = idMap.get(a.task_id);
    const resourceId = resMap.get(a.resource_id);
    if (!taskId || !resourceId) {
      warnings.push("Skipped assignment with missing task/resource.");
      continue;
    }
    const row = addAssignment({
      id: crypto.randomUUID(),
      org_id,
      project_id,
      task_id: taskId,
      resource_id: resourceId,
      units: a.units,
      work_hours: a.work_hours ?? null,
      ...(a.overtime_hours && a.overtime_hours > 0 ? { overtime_hours: a.overtime_hours } : {}),
      ...(isContour(a.contour) && a.contour !== "flat" ? { contour: a.contour } : {}),
      ...(a.rate_table && a.rate_table !== "A" ? { rate_table: a.rate_table } : {}),
    });
    if (a.days?.length) setAssignmentDays(row, a.days);
    assignments += 1;
  }

  let baselines = 0;
  for (const b of baselinesIn) {
    const mapped = b.tasks
      .map((t) => {
        const id = idMap.get(t.id);
        if (!id) return null;
        return {
          id,
          start_date: t.start_date,
          end_date: t.end_date,
          ...(t.duration != null || t.work != null || t.cost != null
            ? { duration: t.duration ?? null, work: t.work ?? null, cost: t.cost ?? null }
            : {}),
        };
      })
      .filter((x): x is BaselineTask => Boolean(x));
    if (!mapped.length) continue;
    addBaselineSnapshot({
      project_id,
      org_id,
      name: b.name,
      created_at: b.created_at,
      kind: b.kind ?? "manual",
      slot: b.slot ?? null,
      costs: b.costs ?? null,
      tasks: mapped,
    });
    baselines += 1;
  }

  // Saved views: shared ones come back for the team (a same-named shared
  // view on the project takes the package's settings); a private one goes
  // back to the person with that name in this organisation, or is skipped.
  let views = 0;
  for (const v of viewsIn) {
    const settings = remapResourceFilter(parseViewSettings(v.settings), resMap);
    const owner = v.shared ? input.actor.id : (matchUser(org_id, v.owner_name)?.id ?? null);
    if (!owner) {
      warnings.push(`Skipped private view "${v.name}": its owner is not in this organisation.`);
      continue;
    }
    const same = listProjectViews(project_id).find(
      (x) =>
        x.shared === v.shared &&
        (v.shared || x.owner === owner) &&
        x.name.toLowerCase() === v.name.trim().toLowerCase()
    );
    if (same) {
      updateScheduleView(same.id, { settings });
    } else if (!viewNameTaken({ projectId: project_id, name: v.name, shared: v.shared, owner })) {
      createScheduleView({ org_id, project_id, name: v.name, owner, shared: v.shared, settings });
    } else {
      continue;
    }
    views += 1;
  }

  // Comments, replies and key decisions, then status pulses. People travel
  // by name: someone not in this organisation keeps their name on the
  // comment with no user behind it. Replies follow their parent comment.
  let comments = 0;
  const commentMap = new Map<string, string>();
  const ordered_comments = [...activityIn.comments].sort(
    (a, b) =>
      Number(Boolean(a.parent_id)) - Number(Boolean(b.parent_id)) ||
      a.created_at.localeCompare(b.created_at)
  );
  for (const c of ordered_comments) {
    const taskId = idMap.get(c.task_id);
    if (!taskId) continue;
    const parentId = c.parent_id ? (commentMap.get(c.parent_id) ?? null) : null;
    const author = matchUser(org_id, c.author_name);
    const row = addComment({
      task_id: taskId,
      author_id: author?.id ?? "",
      author_name: author?.full_name ?? (c.author_name || "Unknown"),
      body: c.body,
      parent_id: parentId,
      created_at: c.created_at,
    });
    commentMap.set(c.id, row.id);
    if (c.pinned_at) {
      const by = matchUser(org_id, c.pinned_by_name);
      setCommentPinned(
        row.id,
        true,
        {
          id: by?.id ?? "",
          name: by?.full_name ?? (c.pinned_by_name || "Unknown"),
        },
        c.pinned_at
      );
    }
    comments += 1;
  }
  // At risk / Blocked episodes (1.46.0+) before the pulses that are their
  // entries, so each entry points at its episode's new id. People travel by
  // name: someone not in this organisation keeps their name with no user
  // behind it. The reminder days come too, so a restore does not repeat
  // reminders already sent.
  let riskEpisodes = 0;
  const episodeMap = new Map<string, string>();
  const statusIn = new Map(tasksIn.map((t) => [t.id, asStatus(t.status)]));
  for (const e of activityIn.riskEpisodes) {
    const taskId = idMap.get(e.task_id);
    if (!taskId || episodeMap.has(e.id)) continue;
    const opener = matchUser(org_id, e.opened_by_name);
    const closer = e.closed_on ? matchUser(org_id, e.closed_by_name) : null;
    const ep = openEpisode({
      task: { id: taskId, org_id, project_id, status: statusIn.get(e.task_id) ?? "todo" },
      level: e.level,
      since: e.since,
      target: e.target ?? null,
      source: e.source,
      actor: null,
      prior_status: e.prior_status ?? null,
      opened_at: e.opened_at,
    });
    patchEpisode(ep.id, {
      opened_by: opener?.id ?? null,
      opened_by_name: opener?.full_name ?? e.opened_by_name ?? null,
      target_moves: e.target_moves,
      closed_on: e.closed_on ?? null,
      closed_at: e.closed_on ? (e.closed_at ?? null) : null,
      closed_by: closer?.id ?? null,
      closed_by_name: e.closed_on ? (closer?.full_name ?? e.closed_by_name ?? null) : null,
      close_reason: e.closed_on ? (e.close_reason ?? "status") : null,
      heads_up_on: e.heads_up_on ?? null,
      reminded_on: e.reminded_on ?? null,
      reminder_count: e.reminder_count,
    });
    episodeMap.set(e.id, ep.id);
    riskEpisodes += 1;
  }

  let statusUpdates = 0;
  for (const u of activityIn.statusUpdates) {
    const taskId = idMap.get(u.task_id);
    if (!taskId) continue;
    const author = matchUser(org_id, u.author_name);
    // An entry whose episode did not come across is restored as a plain pulse.
    const episodeId = u.episode_id ? episodeMap.get(u.episode_id) : undefined;
    addStatusUpdate({
      task: { id: taskId, org_id, project_id },
      pulse: u.pulse,
      summary: u.summary,
      author: {
        id: author?.id ?? "",
        name: author?.full_name ?? (u.author_name || "Unknown"),
      },
      created_at: u.created_at,
      episode: episodeId
        ? {
            id: episodeId,
            target: u.target_date ?? null,
            kind: u.entry_kind ?? (u.pulse === "on_track" ? "close" : "note"),
          }
        : null,
    });
    statusUpdates += 1;
  }

  // Input requests keep who asked whom (by name), the question, deadline,
  // state and answer. Restores notify no one; someone not in this
  // organisation keeps their name with no user behind it.
  let inputRequests = 0;
  for (const r of activityIn.inputRequests) {
    const taskId = idMap.get(r.task_id);
    if (!taskId) continue;
    const from = matchUser(org_id, r.from_name);
    const to = matchUser(org_id, r.to_name);
    addInputRequest({
      task: { id: taskId, org_id, project_id },
      from: { id: from?.id ?? "", name: from?.full_name ?? (r.from_name || "Unknown") },
      to: { id: to?.id ?? "", name: to?.full_name ?? (r.to_name || "Unknown") },
      question: r.question,
      deadline: r.deadline ?? null,
      blocking: r.blocking === true,
      status: r.status,
      answer: r.answer ?? null,
      created_at: r.created_at,
      answered_at: r.answered_at ?? null,
      acknowledged_at: r.acknowledged_at ?? null,
      cancelled_at: r.cancelled_at ?? null,
      cancelled_by_name: r.cancelled_by_name ?? null,
    });
    inputRequests += 1;
  }

  // Handover notes. Restoring into the same project: notes already on it
  // follow their task to its restored copy, and a note that is already
  // there (same text, same time) is not added twice.
  if (input.mode === "update") relinkHandoverTasks(project_id, idMap);
  const names = new Map(listLocalUsers().map((u) => [u.id, u.full_name]));
  const existingNotes = new Set(
    listProjectHandoverNotes(project_id).map(
      (n) => `${n.created_at}\u0000${mentionsToPlain(n.body, (id) => names.get(id))}`
    )
  );
  let handoverNotes = 0;
  for (const n of handoverIn.notes) {
    if (existingNotes.has(`${n.created_at}\u0000${n.body}`)) continue;
    const author = matchUser(org_id, n.author_name);
    const by = (name: string | null | undefined) => {
      const u = matchUser(org_id, name);
      return { by: u?.id ?? null, name: u?.full_name ?? (name || "Unknown") };
    };
    createHandoverNote({
      org_id,
      project_id,
      body: n.body,
      task_id: n.task_id ? (idMap.get(n.task_id) ?? null) : null,
      author: {
        id: author?.id ?? "",
        name: author?.full_name ?? (n.author_name || "Unknown"),
      },
      created_at: n.created_at,
      done: n.done_at ? { at: n.done_at, ...by(n.done_by_name) } : null,
      archived: n.archived_at ? { at: n.archived_at, ...by(n.archived_by_name) } : null,
    });
    handoverNotes += 1;
  }

  // Meeting notes: task links in the body and the "made from this line"
  // links follow the restored tasks. Restoring into the project a note came
  // from re-links that note instead of adding a second copy.
  let notes = 0;
  const actor = { id: input.actor.id, name: input.actor.name };
  const existingMeetingNotes = listMeetingNotes(project_id);
  for (const n of notesIn) {
    const body = remapTaskMarkers(n.body, project_id, idMap);
    const same = existingMeetingNotes.find(
      (e) =>
        e.id === n.id ||
        (e.title === n.title &&
          e.meeting_date === n.meeting_date &&
          e.created_at === n.created_at)
    );
    let note;
    if (same) {
      const relinked = remapTaskMarkers(same.body, project_id, idMap, {
        keepUnmapped: true,
      });
      if (relinked !== same.body) {
        const res = updateMeetingNote(same.id, { body: relinked }, same.version, actor);
        if (!res.ok) continue;
        note = res.note;
      } else {
        note = same;
      }
    } else {
      const author = matchUser(org_id, n.created_by_name);
      const attendees = n.attendee_names
        .map((name) => matchUser(org_id, name)?.id)
        .filter((id): id is string => Boolean(id));
      note = createMeetingNote({
        org_id,
        project_id,
        title: n.title,
        meeting_date: n.meeting_date,
        attendee_ids: attendees,
        body,
        actor: author
          ? { id: author.id, name: author.full_name }
          : { id: input.actor.id, name: n.created_by_name || input.actor.name },
        created_at: n.created_at,
        updated_at: n.updated_at,
      });
    }
    const linked = new Set(lineTaskIds(note.body));
    for (const l of n.tasks) {
      const taskId = idMap.get(l.task_id);
      if (!taskId || !linked.has(taskId.toLowerCase())) continue;
      const by = matchUser(org_id, l.created_by_name);
      addNoteTaskLink({
        note,
        task_id: taskId,
        line_text: l.line_text,
        actor: by
          ? { id: by.id, name: by.full_name }
          : { id: input.actor.id, name: l.created_by_name || input.actor.name },
        created_at: l.created_at,
      });
    }
    notes += 1;
  }

  const span = scheduleDateSpan(listTasks(project_id));
  if (span.start || span.end) {
    setProjectDates(project_id, {
      start_date: project.start_date ?? span.start,
      end_date: project.end_date ?? span.end,
    });
  }

  const batchId = crypto.randomUUID();
  addImportBatch({
    id: batchId,
    org_id,
    project_id,
    filename,
    format: "pmtu",
    created_at: new Date().toISOString(),
    created_by: input.actor.id,
    created_by_name: input.actor.name,
    undone_at: null,
    task_ids: [...idMap.values()],
    calendar_ids: [...calMap.values()],
    resource_ids: [...resMap.values()],
    assignment_ids: [],
    baseline_ids: [],
    mode: input.mode === "update" ? "replace" : "append",
    replaced_task_ids: [],
    change_summary: JSON.stringify(
      summarizeImportChange(tasksBefore, listTasks(project_id))
    ),
  });

  return {
    project: getProject(project_id)!,
    created,
    calendars,
    resources,
    assignments,
    baselines,
    views,
    comments,
    statusUpdates,
    riskEpisodes,
    inputRequests,
    handoverNotes,
    notes,
    replaced,
    warnings,
    batchId,
  };
}
