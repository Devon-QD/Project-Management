import { listLocalUsers } from "@/lib/auth/local-users";
import type { Baseline } from "@/modules/schedule/baselines";
import { listBaselines } from "@/modules/schedule/baselines";
import {
  assignmentDaysByAssignment,
  listAssignments,
  listCalendars,
  listResourceRates,
  listResources,
  type RateInput,
  type ScheduleAssignment,
  type ScheduleCalendar,
  type ScheduleResource,
} from "@/modules/schedule/import/store";
import type { Project } from "@/modules/projects/store";
import type { GanttViewSettings } from "@/modules/schedule/view-settings";
import { listProjectViews } from "@/modules/schedule/views-store";
import { patternFromRow, rowFromPattern, type RecurrenceRow } from "@/lib/schedule/recurrence";
import { listProjectRecurrences, type TaskRecurrence } from "@/modules/schedule/recurrence-store";
import type { SegmentSource } from "@/lib/schedule/segments";
import { listTaskSegments } from "@/modules/schedule/segments-store";
import { mentionsToPlain } from "@/lib/mentions/tokens";
import { listProjectHandoverNotes } from "@/modules/handover/store";
import { listMeetingNotes, listNoteTaskLinks } from "@/modules/notes/store";
import type { TaskPulse } from "@/modules/tasks/activity";
import type {
  EpisodeCloseReason,
  EpisodeEntryKind,
  EpisodeLevel,
  EpisodeSource,
} from "@/modules/tasks/episodes";
import type { InputRequestStatus } from "@/modules/input-requests/model";
import { listProjectInputRequests } from "@/modules/input-requests/store";
import {
  listCommentsForTasks,
  listProjectEpisodes,
  listProjectStatusUpdates,
  listTasks,
  type Task,
  type TaskDependency,
  type TaskStatus,
} from "@/modules/tasks/store";

/** Safe project metadata for the package (no org secrets / auth). */
export type PmtuProjectMeta = {
  id: string;
  code: string;
  name: string;
  description: string;
  status: Project["status"];
  start_date: string | null;
  end_date: string | null;
  health: Project["health"];
  procurement_enabled: boolean;
  procurement_on_schedule: boolean;
  auto_wbs_numbering: boolean;
  /** 1.23.0+: absent in older files (manual). */
  default_schedule_mode?: "manual" | "auto" | null;
  /** 1.25.0+: task times and hour durations; absent = off. */
  part_day_scheduling?: boolean | null;
  /** 1.35.0+: the status date; absent = today. */
  status_date?: string | null;
  custom_fields: Record<string, string>;
  site_address: string | null;
  site_lat: number | null;
  site_lng: number | null;
};

export type PmtuTaskRow = {
  id: string;
  title: string;
  description: string;
  status: Task["status"];
  priority: Task["priority"];
  at_risk: boolean | null;
  assignee_name: string | null;
  start_date: string | null;
  end_date: string | null;
  baseline_start: string | null;
  baseline_due: string | null;
  progress: number;
  parent_id: string | null;
  wbs_code: string | null;
  milestone: boolean | null;
  calendar_id: string | null;
  constraint_type: string | null;
  constraint_date: string | null;
  /** Optional: files from before 1.15 have none. */
  deadline?: string | null;
  /** Optional: files from before 1.23 have none (manual). */
  schedule_mode?: "manual" | "auto" | null;
  leveling_delay?: number | null;
  level_priority?: number | null;
  inactive?: boolean | null;
  /** Elapsed duration (1.36.0+); absent = working time. */
  elapsed_duration?: boolean | null;
  /** Part-day times (1.25.0+), "HH:MM"; absent = whole days. */
  start_time?: string | null;
  end_time?: string | null;
  actual_start_time?: string | null;
  actual_finish_time?: string | null;
  cost_amount: number | null;
  actual_start: string | null;
  actual_finish: string | null;
  import_uid: string | null;
  effort_type: NonNullable<Task["effort_type"]> | null;
  effort_driven: boolean | null;
  work_hours: number | null;
  production_rate: number | null;
  cost_code_id: string | null;
  custom_fields: Record<string, string>;
  dependencies: TaskDependency[];
  /** Recurring tasks (1.18+): the pattern, on the series' summary task. */
  recurrence?: PmtuRecurrence | null;
  /** On an occurrence: its series' summary task (package id) and its number. */
  occurrence_of?: string | null;
  occurrence_index?: number | null;
  /** A split task's pieces (1.19.0+); absent = in one piece. */
  segments?: { start: string; finish: string; reason: string | null; source: SegmentSource | null }[];
};

/** A recurring task's pattern; `resource_ids` are package resource ids. */
export type PmtuRecurrence = RecurrenceRow & { resource_ids: string[] };

export type PmtuCalendarRow = Omit<ScheduleCalendar, "org_id">;
export type PmtuResourceRow = Omit<ScheduleResource, "org_id" | "user_id"> & {
  /** Always null in packages — never export user linkage. */
  user_id: null;
  /** The resource's rate table, oldest first (from 1.7.0); tables B–E carry their letter (1.40). */
  rates: (RateInput & { rate_table?: string | null })[];
};
export type PmtuAssignmentRow = Omit<ScheduleAssignment, "org_id">;
export type PmtuBaselineRow = {
  id: string;
  name: string;
  created_at: string;
  kind: Baseline["kind"];
  slot?: number | null;
  costs?: Baseline["costs"];
  tasks: Baseline["tasks"];
};

/** A saved Gantt view; private ones name their owner (never the user id). */
export type PmtuViewRow = {
  name: string;
  shared: boolean;
  owner_name: string | null;
  settings: GanttViewSettings;
};

/** A task comment; the author by name, mentions as plain "@Name" text. */
export type PmtuCommentRow = {
  id: string;
  task_id: string;
  author_name: string;
  body: string;
  created_at: string;
  parent_id: string | null;
  pinned_at: string | null;
  pinned_by_name: string | null;
};

export type PmtuStatusUpdateRow = {
  id: string;
  task_id: string;
  pulse: TaskPulse;
  summary: string;
  author_name: string;
  created_at: string;
  /** An entry on an At risk / Blocked episode (1.46.0+); absent otherwise. */
  episode_id?: string;
  target_date?: string | null;
  entry_kind?: EpisodeEntryKind | null;
};

/** An At risk / Blocked episode (1.46.0+); people by name, never by user id. */
export type PmtuRiskEpisodeRow = {
  id: string;
  task_id: string;
  level: EpisodeLevel;
  since: string;
  target: string | null;
  target_moves: number;
  source: EpisodeSource;
  prior_status: TaskStatus | null;
  opened_by_name: string | null;
  opened_at: string;
  closed_on: string | null;
  closed_at: string | null;
  closed_by_name: string | null;
  close_reason: EpisodeCloseReason | null;
  heads_up_on: string | null;
  reminded_on: string | null;
  reminder_count: number;
};

/** An input request (1.12.0+); people by name, never by user id. */
export type PmtuInputRequestRow = {
  id: string;
  task_id: string;
  from_name: string;
  to_name: string;
  question: string;
  deadline: string | null;
  blocking: boolean;
  status: InputRequestStatus;
  answer: string | null;
  created_at: string;
  answered_at: string | null;
  acknowledged_at: string | null;
  cancelled_at: string | null;
  cancelled_by_name: string | null;
};

/**
 * Comments, replies, key decisions and status pulses (1.11.0+); input
 * requests (1.12.0+); At risk / Blocked episodes (1.46.0+).
 */
export type PmtuActivity = {
  comments: PmtuCommentRow[];
  statusUpdates: PmtuStatusUpdateRow[];
  inputRequests: PmtuInputRequestRow[];
  riskEpisodes: PmtuRiskEpisodeRow[];
};

/** A handover note (1.13.0+): people by name, mentions as plain text. */
export type PmtuHandoverNoteRow = {
  id: string;
  body: string;
  task_id: string | null;
  author_name: string;
  created_at: string;
  done_at: string | null;
  done_by_name: string | null;
  archived_at: string | null;
  archived_by_name: string | null;
};

export type PmtuHandover = { notes: PmtuHandoverNoteRow[] };

/** Attachment stub for later “export with attachments”. */
export type PmtuFilesIndex = {
  included: false;
  mode: "schedule-only";
  /** Reserved: file_objects metadata list when attachments ship. */
  objects: [];
  note: string;
};

export type PmtuMeetingNoteRow = {
  id: string;
  title: string;
  meeting_date: string;
  attendee_names: string[];
  body: string;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
  tasks: {
    task_id: string;
    line_text: string;
    created_by_name: string | null;
    created_at: string;
  }[];
};

export type PmtuScheduleSnapshot = {
  project: PmtuProjectMeta;
  tasks: PmtuTaskRow[];
  calendars: PmtuCalendarRow[];
  resources: PmtuResourceRow[];
  assignments: PmtuAssignmentRow[];
  baselines: PmtuBaselineRow[];
  views: PmtuViewRow[];
  activity: PmtuActivity;
  handover: PmtuHandover;
  notes: PmtuMeetingNoteRow[];
  files: PmtuFilesIndex;
};

function projectMeta(project: Project): PmtuProjectMeta {
  return {
    id: project.id,
    code: project.code,
    name: project.name,
    description: project.description,
    status: project.status === "completed" ? "completed" : "active",
    start_date: project.start_date,
    end_date: project.end_date,
    health: project.health,
    procurement_enabled: project.procurement_enabled !== false,
    procurement_on_schedule: project.procurement_on_schedule !== false,
    auto_wbs_numbering: project.auto_wbs_numbering !== false,
    ...(project.default_schedule_mode === "auto" ? { default_schedule_mode: "auto" as const } : {}),
    ...(project.part_day_scheduling ? { part_day_scheduling: true } : {}),
    ...(project.status_date ? { status_date: project.status_date.slice(0, 10) } : {}),
    custom_fields: { ...(project.custom_fields ?? {}) },
    site_address: project.site_address ?? null,
    site_lat: project.site_lat ?? null,
    site_lng: project.site_lng ?? null,
  };
}

/** The series fields of a task row; none on a task that is not recurring. */
function recurrenceFields(t: Task, series: Map<string, TaskRecurrence>): Partial<PmtuTaskRow> {
  const rec = t.recurrence_id ? series.get(t.recurrence_id) : undefined;
  if (!rec) return {};
  if (t.occurrence_index == null) {
    if (rec.summary_task_id !== t.id) return {};
    return { recurrence: { ...rowFromPattern(patternFromRow(rec)), resource_ids: [...rec.resource_ids] } };
  }
  return { occurrence_of: rec.summary_task_id, occurrence_index: t.occurrence_index };
}

function taskRow(t: Task, series: Map<string, TaskRecurrence> = new Map()): PmtuTaskRow {
  const pieces = listTaskSegments(t.id);
  return {
    id: t.id,
    title: t.title,
    description: t.description,
    status: t.status,
    priority: t.priority,
    at_risk: t.at_risk ?? null,
    assignee_name: t.assignee_name,
    start_date: t.start_date,
    end_date: t.end_date,
    baseline_start: t.baseline_start ?? null,
    baseline_due: t.baseline_due ?? null,
    progress: t.progress,
    parent_id: t.parent_id,
    wbs_code: t.wbs_code ?? null,
    milestone: t.milestone ?? null,
    calendar_id: t.calendar_id ?? null,
    constraint_type: t.constraint_type ?? null,
    constraint_date: t.constraint_date ?? null,
    deadline: t.deadline ?? null,
    ...(t.schedule_mode ? { schedule_mode: t.schedule_mode } : {}),
    ...(t.leveling_delay ? { leveling_delay: t.leveling_delay } : {}),
    ...(t.level_priority != null ? { level_priority: t.level_priority } : {}),
    ...(t.inactive ? { inactive: true } : {}),
    ...(t.elapsed_duration ? { elapsed_duration: true } : {}),
    ...(t.start_time ? { start_time: t.start_time } : {}),
    ...(t.end_time ? { end_time: t.end_time } : {}),
    ...(t.actual_start_time ? { actual_start_time: t.actual_start_time } : {}),
    ...(t.actual_finish_time ? { actual_finish_time: t.actual_finish_time } : {}),
    cost_amount: t.cost_amount ?? null,
    actual_start: t.actual_start ?? null,
    actual_finish: t.actual_finish ?? null,
    import_uid: t.import_uid ?? null,
    effort_type: t.effort_type ?? null,
    effort_driven: t.effort_driven ?? null,
    work_hours: t.work_hours ?? null,
    production_rate: t.production_rate ?? null,
    cost_code_id: t.cost_code_id ?? null,
    custom_fields: { ...(t.custom_fields ?? {}) },
    dependencies: (t.dependencies ?? []).map((d) => ({
      depends_on_task_id: d.depends_on_task_id,
      type: d.type,
      lag_days: d.lag_days ?? 0,
      ...(d.lag_unit === "h" ? { lag_unit: "h" as const, lag_hours: d.lag_hours ?? null } : {}),
    })),
    ...recurrenceFields(t, series),
    ...(pieces.length >= 2
      ? {
          segments: pieces.map((p) => ({
            start: p.start,
            finish: p.finish,
            reason: p.reason ?? null,
            source: p.source ?? null,
          })),
        }
      : {}),
  };
}

function viewRows(projectId: string): PmtuViewRow[] {
  const names = new Map(listLocalUsers().map((u) => [u.id, u.full_name]));
  return listProjectViews(projectId)
    .map((v) => ({
      name: v.name,
      shared: v.shared,
      owner_name: v.shared ? null : (v.owner ? (names.get(v.owner) ?? null) : null),
      settings: v.settings,
    }))
    // A private view whose owner has gone has nobody to restore it to.
    .filter((v) => v.shared || v.owner_name);
}

/** Comments, pulses and episodes on the project's live tasks; never user ids. */
function activityRows(taskIds: Set<string>, projectId: string): PmtuActivity {
  const names = new Map(listLocalUsers().map((u) => [u.id, u.full_name]));
  const plain = (text: string) => mentionsToPlain(text, (id) => names.get(id));
  const nameOf = (id: string | null, fallback: string | null) =>
    (id ? names.get(id) : null) ?? fallback ?? null;
  const comments = listCommentsForTasks(taskIds);
  const ids = new Set(comments.map((c) => c.id));
  const episodes = listProjectEpisodes(projectId).filter((e) => taskIds.has(e.task_id));
  const episodeIds = new Set(episodes.map((e) => e.id));
  return {
    comments: comments
      .map((c) => ({
        id: c.id,
        task_id: c.task_id,
        author_name: names.get(c.author_id) ?? c.author_name,
        body: plain(c.body),
        created_at: c.created_at,
        parent_id: c.parent_id && ids.has(c.parent_id) ? c.parent_id : null,
        pinned_at: c.pinned_at ?? null,
        pinned_by_name: c.pinned_at
          ? ((c.pinned_by ? names.get(c.pinned_by) : null) ?? c.pinned_by_name ?? null)
          : null,
      }))
      .filter((c) => c.body.trim()),
    statusUpdates: listProjectStatusUpdates(projectId)
      .filter((u) => taskIds.has(u.task_id))
      .map((u) => ({
        id: u.id,
        task_id: u.task_id,
        pulse: u.pulse,
        summary: u.summary,
        author_name: names.get(u.author_id) ?? u.author_name,
        created_at: u.created_at,
        ...(u.episode_id && episodeIds.has(u.episode_id)
          ? {
              episode_id: u.episode_id,
              target_date: u.target_date ?? null,
              entry_kind: u.entry_kind ?? null,
            }
          : {}),
      })),
    inputRequests: listProjectInputRequests(projectId)
      .filter((r) => taskIds.has(r.task_id))
      .map((r) => ({
        id: r.id,
        task_id: r.task_id,
        from_name: names.get(r.from_user_id) ?? r.from_name,
        to_name: names.get(r.to_user_id) ?? r.to_name,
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
      })),
    riskEpisodes: episodes.map((e) => ({
      id: e.id,
      task_id: e.task_id,
      level: e.level,
      since: e.since,
      target: e.target ?? null,
      target_moves: e.target_moves ?? 0,
      source: e.source,
      prior_status: e.prior_status ?? null,
      opened_by_name: nameOf(e.opened_by, e.opened_by_name),
      opened_at: e.opened_at,
      closed_on: e.closed_on ?? null,
      closed_at: e.closed_at ?? null,
      closed_by_name: e.closed_on ? nameOf(e.closed_by, e.closed_by_name) : null,
      close_reason: e.close_reason ?? null,
      heads_up_on: e.heads_up_on ?? null,
      reminded_on: e.reminded_on ?? null,
      reminder_count: e.reminder_count ?? 0,
    })),
  };
}

/** Handover notes, oldest first; links only to tasks in the package. */
function handoverRows(taskIds: Set<string>, projectId: string): PmtuHandover {
  const names = new Map(listLocalUsers().map((u) => [u.id, u.full_name]));
  const nameOf = (id: string | null, fallback: string | null) =>
    (id ? names.get(id) : null) ?? fallback ?? null;
  return {
    notes: listProjectHandoverNotes(projectId)
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((n) => ({
        id: n.id,
        body: mentionsToPlain(n.body, (id) => names.get(id)),
        task_id: n.task_id && taskIds.has(n.task_id) ? n.task_id : null,
        author_name: nameOf(n.author_id, n.author_name) ?? "",
        created_at: n.created_at,
        done_at: n.done_at,
        done_by_name: n.done_at ? nameOf(n.done_by, n.done_by_name) : null,
        archived_at: n.archived_at,
        archived_by_name: n.archived_at ? nameOf(n.archived_by, n.archived_by_name) : null,
      }))
      .filter((n) => n.body.trim()),
  };
}

/** Meeting notes (1.14.0): attendees and authors by name, never user ids. */
function meetingNoteRows(taskIds: Set<string>, projectId: string): PmtuMeetingNoteRow[] {
  const names = new Map(listLocalUsers().map((u) => [u.id, u.full_name]));
  return listMeetingNotes(projectId).map((n) => ({
    id: n.id,
    title: n.title,
    meeting_date: n.meeting_date,
    attendee_names: n.attendee_ids
      .map((id) => names.get(id))
      .filter((name): name is string => Boolean(name)),
    body: mentionsToPlain(n.body, (id) => names.get(id)),
    created_by_name: names.get(n.created_by) ?? n.created_by_name ?? null,
    created_at: n.created_at,
    updated_at: n.updated_at,
    tasks: listNoteTaskLinks(n.id)
      .filter((l) => taskIds.has(l.task_id))
      .map((l) => ({
        task_id: l.task_id,
        line_text: mentionsToPlain(l.line_text, (id) => names.get(id)),
        created_by_name: names.get(l.created_by) ?? l.created_by_name ?? null,
        created_at: l.created_at,
      })),
  }));
}

export function collectScheduleSnapshot(project: Project): PmtuScheduleSnapshot {
  const projectId = project.id;
  const tasks = listTasks(projectId);
  const series = new Map(listProjectRecurrences(projectId).map((r) => [r.id, r]));
  return {
    project: projectMeta(project),
    tasks: tasks.map((t) => taskRow(t, series)),
    calendars: listCalendars(projectId).map((c) => ({
      id: c.id,
      project_id: c.project_id,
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
      // Shift hours (release H), only when the calendar has them.
      ...(c.working_times ? { working_times: c.working_times } : {}),
    })),
    resources: listResources(projectId).map((r) => ({
      id: r.id,
      project_id: r.project_id,
      msp_uid: r.msp_uid,
      name: r.name,
      type: r.type,
      user_id: null,
      calendar_id: r.calendar_id,
      max_units: r.max_units ?? null,
      standard_rate: r.standard_rate ?? null,
      unit_label: r.unit_label ?? null,
      cost_per_use: r.cost_per_use ?? null,
      cost_code_id: r.cost_code_id ?? null,
      ...(r.max_overtime_week != null ? { max_overtime_week: r.max_overtime_week } : {}),
      ...(r.availability?.length ? { availability: r.availability } : {}),
      // Every table, A first (1.40: B–E carry their letter).
      rates: listResourceRates(r.id, "all")
        .sort((a, b) => (a.rate_table ?? "A").localeCompare(b.rate_table ?? "A"))
        .map((x) => ({
          effective_from: x.effective_from,
          standard_rate: x.standard_rate,
          overtime_rate: x.overtime_rate ?? null,
          ...(x.rate_table && x.rate_table !== "A" ? { rate_table: x.rate_table } : {}),
        })),
    })),
    assignments: (() => {
      const typed = assignmentDaysByAssignment([projectId]);
      return listAssignments(projectId).map((a) => ({
        id: a.id,
        project_id: a.project_id,
        task_id: a.task_id,
        resource_id: a.resource_id,
        units: a.units,
        work_hours: a.work_hours ?? null,
        ...(a.overtime_hours && a.overtime_hours > 0 ? { overtime_hours: a.overtime_hours } : {}),
        ...(a.contour && a.contour !== "flat" ? { contour: a.contour } : {}),
        ...(a.rate_table && a.rate_table !== "A" ? { rate_table: a.rate_table } : {}),
        ...(typed.get(a.id)?.length
          ? {
              days: typed.get(a.id)!.map((d) => ({
                date: d.date,
                hours: d.hours,
                ...(d.overtime_hours ? { overtime_hours: d.overtime_hours } : {}),
              })),
            }
          : {}),
      }));
    })(),
    baselines: listBaselines(projectId).map((b) => ({
      id: b.id,
      name: b.name,
      created_at: b.created_at,
      kind: b.kind ?? "manual",
      // Project baseline number and what was kept besides dates (1.38).
      ...(b.slot != null ? { slot: b.slot } : {}),
      ...(b.costs ? { costs: b.costs } : {}),
      tasks: b.tasks.map((t) => ({
        id: t.id,
        start_date: t.start_date,
        end_date: t.end_date,
        ...(t.duration != null || t.work != null || t.cost != null
          ? { duration: t.duration ?? null, work: t.work ?? null, cost: t.cost ?? null }
          : {}),
      })),
    })),
    views: viewRows(projectId),
    activity: activityRows(new Set(tasks.map((t) => t.id)), projectId),
    handover: handoverRows(new Set(tasks.map((t) => t.id)), projectId),
    notes: meetingNoteRows(new Set(tasks.map((t) => t.id)), projectId),
    files: {
      included: false,
      mode: "schedule-only",
      objects: [],
      note: "Attachments omitted in schedule-only v1; file_objects list reserved for later.",
    },
  };
}
