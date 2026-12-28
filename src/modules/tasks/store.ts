import { isStaleVersion } from "@/lib/live/conflict";
import { parseMentionIds } from "@/lib/mentions/tokens";
import {
  DEFAULT_EFFORT_TYPE,
  type EffortType,
} from "@/lib/schedule/effort";
import { memoryRepo } from "@/lib/persistence/repo";
import {
  isSeeded,
  markSeeded,
  persistentArray,
  skipDemoSeed,
  touch,
} from "@/lib/persistence/state";
import type { TaskPulse } from "@/modules/tasks/activity";
import {
  astDay,
  CLOSE_REASON_LABEL,
  type EpisodeCloseReason,
  type EpisodeEntryKind,
  type EpisodeLevel,
  type EpisodeSource,
  type TaskRiskEpisode,
} from "@/modules/tasks/episodes";
import { applyQtyProgress } from "@/modules/tasks/qty-progress";
import {
  nextSiblingCode,
  plannedOutlineCodes,
  trimWbs,
} from "@/modules/tasks/wbs";
import { projectHasBaseline } from "@/modules/schedule/baselines";

export type TaskStatus =
  "todo" | "in_progress" | "blocked" | "done" | "cancelled" | "na";

export type TaskPriority = "low" | "medium" | "high" | "critical";

/** Roadmap view bucket (Monday-style now/next/later). Null = unset. */
export type RoadmapHorizon = "now" | "next" | "later";

/** Manual (dates stay put; null on old rows) or automatic (dates follow links). */
export type TaskScheduleMode = "manual" | "auto";

/** Finish-to-start (default), start-to-start, finish-to-finish, start-to-finish. */
export type DependencyType = "FS" | "SS" | "FF" | "SF";

export type TaskDependency = {
  /** Row id. Kept on the read model so it matches what was loaded from SQL. */
  id?: string;
  depends_on_task_id: string;
  /** NULL on rows written before link types existed = FS. */
  type: DependencyType | null;
  /**
   * Working days. With `lag_unit` "h" the nearest whole days; `lag_hours` is
   * exact. With "ed"/"eh" (elapsed, 1.36) a working-day estimate; the engines
   * use `lag_hours`.
   */
  lag_days: number | null;
  /** "h" = the lag was given in working hours (part-day dates, 1.25). Null / "d" = days. */
  lag_unit?: "d" | "h" | "ed" | "eh" | null;
  /** The lag in working hours when `lag_unit` is "h"; in clock hours when "ed" or "eh". */
  lag_hours?: number | null;
};

export type TaskDependencyRow = TaskDependency & {
  id: string;
  task_id: string;
};

export type TaskChecklistItem = {
  id: string;
  task_id: string;
  text: string;
  done: boolean;
};

export type Task = {
  id: string;
  org_id: string;
  project_id: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  /** Late delivery / procurement risk. Not a status; dates stay stored. */
  at_risk?: boolean | null;
  assignee_id: string | null;
  assignee_name: string | null;
  start_date: string | null;
  /** Due date. */
  end_date: string | null;
  /** First-set dates; never moved by later reschedules. */
  baseline_start?: string | null;
  baseline_due?: string | null;
  /** Who must act now; null = the assignee. */
  ball_in_court_id?: string | null;
  ball_in_court_name?: string | null;
  /** Dates cannot be changed (reserved for contractual time-bar tasks). */
  date_locked?: boolean | null;
  task_type?: string | null;
  contract_id?: string | null;
  clause_ref_id?: string | null;
  source_type?: string | null;
  source_id?: string | null;
  /** MSP / P6 UID from the last import (match-by-UID). */
  import_uid?: string | null;
  contract_deadline_id?: string | null;
  is_time_bar?: boolean | null;
  owner_role_key?: string | null;
  approver_role_key?: string | null;
  template_id?: string | null;
  auto_generated?: boolean | null;
  waived_at?: string | null;
  waived_reason?: string | null;
  /** Manual "Mark overdue" flag (reason + who/when); cleared by date change or completion. */
  overdue_flag_reason?: string | null;
  overdue_flagged_by?: string | null;
  overdue_flagged_by_name?: string | null;
  overdue_flagged_at?: string | null;
  progress: number;
  /** Installed quantity; when planned > 0, progress % is measured/planned. */
  qty_planned?: number | null;
  qty_measured?: number | null;
  qty_unit?: string | null;
  parent_id: string | null;
  /** Imported / editable WBS code (OutlineNumber). */
  wbs_code?: string | null;
  /** Marked as a milestone (MS Project Milestone). A one-day task is not one (1.57). */
  milestone?: boolean | null;
  /** Working calendar for this task; null = project calendar. */
  calendar_id?: string | null;
  /** MSP ConstraintType (ASAP default). */
  constraint_type?: string | null;
  constraint_date?: string | null;
  /**
   * Deadline (date-only). Unlike a constraint it never moves the task; CPM
   * caps the late finish with it, so float goes negative when the task is
   * planned to finish after it. A contract deadline (`contract_deadline_id`)
   * takes precedence: see `lib/schedule/deadline`.
   */
  deadline?: string | null;
  /**
   * Recurring tasks (release E): the series (`task_recurrences`) this task
   * belongs to. The recurring summary carries it with no occurrence_index;
   * each occurrence carries it with its 1-based number in the series.
   */
  recurrence_id?: string | null;
  occurrence_index?: number | null;
  /**
   * The task's own cost figure (not a budget line). Cost loading counts it
   * only when the task's resources give it no cost.
   */
  cost_amount?: number | null;
  /** Budget cost code for this task's schedule cost when its resources have none. */
  cost_code_id?: string | null;
  /** Optional MSP ActualStart / ActualFinish (date-only). Not cost actuals. */
  actual_start?: string | null;
  actual_finish?: string | null;
  /**
   * Planned effort (hours only — no story points). Workload spreads this
   * across working days; when null, falls back to duration × calendar hours_per_day.
   */
  estimate_hours?: number | null;
  /**
   * Effort-driven scheduling (lib/schedule/effort.ts). What stays put when
   * crew, hours or duration change: fixed_duration (default) | fixed_units |
   * fixed_work. Not `task_type`, which contracts use.
   */
  effort_type?: EffortType | null;
  /** Adding or removing resources shares the existing work. */
  effort_driven?: boolean | null;
  /** Total planned work in hours (sum of the task's assignment hours). */
  work_hours?: number | null;
  /** Quantity per working day at 100% crew; duration = qty_planned ÷ (rate × crew). */
  production_rate?: number | null;
  /** Roadmap bucket for milestones/summaries. */
  roadmap_horizon?: RoadmapHorizon | null;
  target_quarter?: string | null;
  /**
   * Automatic scheduling (1.23): "auto" dates follow links, durations,
   * constraints and calendar (lib/schedule/auto-schedule.ts); "manual" (or
   * null, every task from before) keeps the dates where they were put.
   */
  schedule_mode?: TaskScheduleMode | null;
  /** Working days an automatic task waits after its early start (levelling). */
  leveling_delay?: number | null;
  /**
   * Project's Priority, 0–1000 (1.41, lib/schedule/level-priority.ts).
   * Null = the number for `priority`; 1000 = levelling never moves it.
   */
  level_priority?: number | null;
  /**
   * Inactive (1.45, Project's Active = No): the task stays in the plan with
   * its status and progress, but takes no part in the critical path,
   * automatic scheduling, cost, resource load or % complete
   * (lib/schedule/progress.ts `isOutOfPlan`). Successors ignore its links.
   */
  inactive?: boolean | null;
  /**
   * An elapsed duration (1.36, "5ed"): the task runs on the project's
   * Elapsed calendar (every day, round the clock) and shows its duration
   * in elapsed days or hours.
   */
  elapsed_duration?: boolean | null;
  /**
   * Part-day dates (1.25, lib/schedule/part-day.ts): "HH:MM" on the start
   * and finish dates. Null = the start (or end) of the calendar's working
   * day, so a task without times is whole days.
   */
  start_time?: string | null;
  end_time?: string | null;
  actual_start_time?: string | null;
  actual_finish_time?: string | null;
  custom_fields?: Record<string, string>;
  /** Read-model cache; write via task_dependencies. */
  dependencies: TaskDependency[];
  /** Read-model cache; write via task_checklist_items. */
  checklist: { id: string; text: string; done: boolean }[];
  version: number;
  deleted_at: string | null;
  updated_at: string;
};

export type TaskComment = {
  id: string;
  task_id: string;
  author_id: string;
  author_name: string;
  body: string;
  /** Mentioned user ids (legacy rows may hold bare @handles). */
  mentions: string[];
  created_at: string;
  /** Top comment this replies to (one level deep); null/absent = top level. */
  parent_id?: string | null;
  /** Pinned as a key decision: when and by whom (null/absent = not pinned). */
  pinned_at?: string | null;
  pinned_by?: string | null;
  pinned_by_name?: string | null;
};

/** A status pulse: On track / At risk / Blocked plus a short summary (1.11.0). */
export type TaskStatusUpdate = {
  id: string;
  org_id: string;
  project_id: string;
  task_id: string;
  pulse: TaskPulse;
  summary: string;
  author_id: string;
  author_name: string;
  created_at: string;
  /** The At risk / Blocked episode this entry belongs to (1.46.0). */
  episode_id?: string | null;
  /** The episode's back-on-track date as of this entry. */
  target_date?: string | null;
  /** What the entry did to its episode. */
  entry_kind?: EpisodeEntryKind | null;
};

export type TaskDateChangeSource =
  | "drawer"
  | "table"
  | "board"
  | "gantt"
  | "dependency"
  | "what-if"
  | "usage"
  /** Automatic scheduling moved it (1.23): links, durations, calendar. */
  | "auto";

export type TaskDateChange = {
  id: string;
  org_id: string;
  project_id: string;
  task_id: string;
  old_start: string | null;
  old_due: string | null;
  new_start: string | null;
  new_due: string | null;
  /** Part-day dates (1.25): the times with the dates, when set. */
  old_start_time?: string | null;
  old_due_time?: string | null;
  new_start_time?: string | null;
  new_due_time?: string | null;
  reason: string;
  source: TaskDateChangeSource;
  changed_by: string;
  changed_by_name: string;
  changed_at: string;
};

/**
 * Append-only status transition (peer of TaskDateChange).
 * Data first for CFD / throughput; Linear-like activity trail UI later.
 */
export type TaskStatusEvent = {
  id: string;
  org_id: string;
  project_id: string;
  task_id: string;
  from_status: TaskStatus | null;
  to_status: TaskStatus;
  changed_at: string;
  changed_by: string | null;
  changed_by_name: string | null;
};

export type TaskStatusActor = { id: string; name: string };

const STATUS_EVENTS_BACKFILL_FLAG = "backfill.task_status_events";

/** Tasks + comments are DB-backed (see src/lib/persistence). */
function tasksMemory() {
  return {
    tasks: persistentArray<Task>("tasks", () => []),
    comments: persistentArray<TaskComment>("task_comments", () => []),
    dateChanges: persistentArray<TaskDateChange>("task_date_changes", () => []),
    statusEvents: persistentArray<TaskStatusEvent>("task_status_events", () => []),
    statusUpdates: persistentArray<TaskStatusUpdate>("task_status_updates", () => []),
    riskEpisodes: persistentArray<TaskRiskEpisode>("task_risk_episodes", () => []),
    dependencies: persistentArray<TaskDependencyRow>("task_dependencies", () => []),
    checklist: persistentArray<TaskChecklistItem>("task_checklist_items", () => []),
  };
}

const taskChecklistRepo = memoryRepo(
  tasksMemory().checklist,
  "task_checklist_items"
);

function replaceForParent<T>(
  rows: T[],
  parentKey: keyof T,
  parentId: string,
  next: T[]
) {
  for (let i = rows.length - 1; i >= 0; i--) {
    if (rows[i]![parentKey] === parentId) rows.splice(i, 1);
  }
  rows.push(...next);
}

/**
 * Same shape and key order as persistence's attachPromotedChildren
 * ({ id, depends_on_task_id, type, lag_days }). Dropping `id` here made every
 * task read look like an edit, so each full flush rewrote and audited every
 * task in the project.
 */
function depView(d: TaskDependencyRow): TaskDependency {
  return {
    id: d.id,
    depends_on_task_id: d.depends_on_task_id,
    type: d.type ?? null,
    lag_days: d.lag_days ?? null,
    lag_unit: d.lag_unit ?? null,
    lag_hours: d.lag_hours ?? null,
  };
}

export function listTaskDependencies(taskId: string): TaskDependency[] {
  return tasksMemory()
    .dependencies.filter((d) => d.task_id === taskId)
    .map(depView);
}

export function listTaskChecklist(taskId: string) {
  return taskChecklistRepo.list((c) => c.task_id === taskId).map((c) => ({
    id: c.id,
    text: c.text,
    done: c.done,
  }));
}

/**
 * A stored link row for `taskId`. Every writer (one task or the bulk import
 * paths) goes through here, so hour lags (1.25) keep their unit and hours.
 */
const KEPT_LAG_UNITS = new Set(["h", "ed", "eh"]);

function dependencyRow(taskId: string, d: TaskDependency): TaskDependencyRow {
  return {
    id: crypto.randomUUID(),
    task_id: taskId,
    depends_on_task_id: d.depends_on_task_id,
    type: d.type,
    lag_days: d.lag_days,
    lag_unit: KEPT_LAG_UNITS.has(d.lag_unit ?? "") && Number.isFinite(d.lag_hours) ? d.lag_unit! : null,
    lag_hours: KEPT_LAG_UNITS.has(d.lag_unit ?? "") && Number.isFinite(d.lag_hours) ? d.lag_hours! : null,
  };
}

export function setTaskDependencies(taskId: string, deps: TaskDependency[]) {
  const mem = tasksMemory();
  replaceForParent(
    mem.dependencies,
    "task_id",
    taskId,
    deps.map((d) => dependencyRow(taskId, d))
  );
  const task = mem.tasks.find((t) => t.id === taskId);
  if (task) task.dependencies = listTaskDependencies(taskId);
  touch("task_dependencies");
  touch("tasks");
  return task?.dependencies ?? listTaskDependencies(taskId);
}

export function setTaskChecklist(
  taskId: string,
  items: { id: string; text: string; done: boolean }[]
) {
  const mem = tasksMemory();
  replaceForParent(
    mem.checklist,
    "task_id",
    taskId,
    items.map((c) => ({
      id: c.id || crypto.randomUUID(),
      task_id: taskId,
      text: c.text,
      done: c.done,
    }))
  );
  const task = mem.tasks.find((t) => t.id === taskId);
  if (task) task.checklist = listTaskChecklist(taskId);
  touch("task_checklist_items");
  touch("tasks");
  return task?.checklist ?? listTaskChecklist(taskId);
}

function withBaseline<T extends Task>(row: T): T {
  if (row.baseline_start == null && row.baseline_due == null) {
    row.baseline_start = row.start_date;
    row.baseline_due = row.end_date;
  }
  return row;
}

function addDays(isoDate: string | null, days: number) {
  const base = isoDate ? new Date(isoDate) : new Date();
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

export type CreateTaskInput = {
  org_id: string;
  project_id: string;
  title: string;
  description?: string;
  priority?: TaskPriority;
  parent_id?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  progress?: number;
  status?: TaskStatus;
  /** Late-delivery / status-pulse risk flag (restores keep it). */
  at_risk?: boolean | null;
  assignee_id?: string | null;
  assignee_name?: string | null;
  dependencies?: TaskDependency[];
  baseline_start?: string | null;
  baseline_due?: string | null;
  wbs_code?: string | null;
  /** When false, skip auto outline WBS (project setting off). Default on. */
  auto_wbs?: boolean;
  milestone?: boolean | null;
  calendar_id?: string | null;
  constraint_type?: string | null;
  constraint_date?: string | null;
  deadline?: string | null;
  recurrence_id?: string | null;
  occurrence_index?: number | null;
  cost_amount?: number | null;
  cost_code_id?: string | null;
  custom_fields?: Record<string, string>;
  actual_start?: string | null;
  actual_finish?: string | null;
  effort_type?: EffortType | null;
  effort_driven?: boolean | null;
  work_hours?: number | null;
  production_rate?: number | null;
  source_type?: string | null;
  source_id?: string | null;
  import_uid?: string | null;
  /** Set only when given, so tasks stay manual (null) by default. */
  schedule_mode?: TaskScheduleMode | null;
  leveling_delay?: number | null;
  level_priority?: number | null;
  inactive?: boolean | null;
  elapsed_duration?: boolean | null;
  /** Part-day times (1.25), "HH:MM"; set only when given. */
  start_time?: string | null;
  end_time?: string | null;
  actual_start_time?: string | null;
  actual_finish_time?: string | null;
  /** Who created the task (status event actor). */
  actor?: TaskStatusActor | null;
};

export function createTask(input: CreateTaskInput) {
  const parentId = input.parent_id ?? null;
  if (parentId) {
    const parent = getTask(parentId);
    if (!parent || parent.project_id !== input.project_id) {
      throw new Error("invalid_parent");
    }
  }
  const explicitWbs = input.wbs_code !== undefined;
  const wbsCode = explicitWbs
    ? input.wbs_code || null
    : input.auto_wbs === false
      ? null
      : nextSiblingCode(
          listTasks(input.project_id).filter((t) => t.parent_id === parentId),
          parentId ? (getTask(parentId)?.wbs_code ?? null) : null
        );
  const row = buildTaskRow(input, wbsCode);
  tasksMemory().tasks.push(row);
  setTaskDependencies(row.id, input.dependencies ?? []);
  setTaskChecklist(row.id, []);
  recordTaskStatusChange({
    task: row,
    from_status: null,
    to_status: row.status,
    actor: input.actor ?? null,
    changed_at: row.updated_at,
  });
  touch("tasks");
  return row;
}

/** The row createTask stores (no lookups: the caller settled parent and WBS). */
function buildTaskRow(input: CreateTaskInput, wbsCode: string | null, id?: string): Task {
  const parentId = input.parent_id ?? null;
  const today = new Date().toISOString().slice(0, 10);
  const start = input.start_date === undefined ? today : input.start_date;
  const end =
    input.end_date === undefined ? addDays(start ?? today, 7) : input.end_date;
  const progress = Math.min(100, Math.max(0, Math.round(input.progress ?? 0)));
  const status =
    input.status ??
    (progress >= 100 ? "done" : progress > 0 ? "in_progress" : "todo");
  const baselineStart = input.baseline_start ?? start;
  const baselineDue = input.baseline_due ?? end;
  return {
    id: id ?? crypto.randomUUID(),
    org_id: input.org_id,
    project_id: input.project_id,
    title: input.title.trim(),
    description: input.description ?? "",
    status,
    priority: input.priority ?? "medium",
    at_risk: input.at_risk === true,
    assignee_id: input.assignee_id ?? null,
    assignee_name: input.assignee_name ?? null,
    start_date: start,
    end_date: end,
    baseline_start: baselineStart,
    baseline_due: baselineDue,
    ball_in_court_id: null,
    ball_in_court_name: null,
    date_locked: false,
    progress,
    qty_planned: null,
    qty_measured: null,
    qty_unit: null,
    parent_id: parentId,
    wbs_code: wbsCode,
    milestone: input.milestone ?? false,
    calendar_id: input.calendar_id ?? null,
    constraint_type: input.constraint_type ?? "ASAP",
    constraint_date: input.constraint_date ?? null,
    deadline: input.deadline ?? null,
    recurrence_id: input.recurrence_id ?? null,
    occurrence_index: input.recurrence_id ? (input.occurrence_index ?? null) : null,
    cost_amount: input.cost_amount ?? null,
    ...(input.cost_code_id ? { cost_code_id: input.cost_code_id } : {}),
    custom_fields: input.custom_fields ?? {},
    actual_start: input.actual_start ?? null,
    actual_finish: input.actual_finish ?? null,
    source_type: input.source_type ?? null,
    source_id: input.source_id ?? null,
    import_uid: input.import_uid ?? null,
    estimate_hours: null,
    effort_type: input.effort_type ?? DEFAULT_EFFORT_TYPE,
    effort_driven: input.effort_driven ?? false,
    work_hours: input.work_hours ?? null,
    production_rate: input.production_rate ?? null,
    roadmap_horizon: null,
    target_quarter: null,
    ...(input.schedule_mode ? { schedule_mode: input.schedule_mode } : {}),
    ...(input.leveling_delay ? { leveling_delay: input.leveling_delay } : {}),
    ...(input.level_priority != null ? { level_priority: input.level_priority } : {}),
    ...(input.inactive ? { inactive: true } : {}),
    ...(input.elapsed_duration ? { elapsed_duration: true } : {}),
    ...(input.start_time ? { start_time: input.start_time } : {}),
    ...(input.end_time ? { end_time: input.end_time } : {}),
    ...(input.actual_start_time ? { actual_start_time: input.actual_start_time } : {}),
    ...(input.actual_finish_time ? { actual_finish_time: input.actual_finish_time } : {}),
    dependencies: [],
    checklist: [],
    version: 1,
    deleted_at: null,
    updated_at: new Date().toISOString(),
  };
}

/**
 * Many tasks at once (schedule import, 1.27.0): the same rows, links and
 * status events as calling createTask for each input in order, in one pass
 * over the store. createTask looks the parent up and rewrites the task's
 * links and checklist with scans of every task and link, which made a
 * 25,000-task import take minutes.
 *
 * Each input may bring its id, so a parent can be named before its row is
 * made, and must state its WBS code (imports always do). A parent must be a
 * live task of the same project, existing or earlier in `inputs`.
 */
export function createTasksBulk(inputs: readonly (CreateTaskInput & { id?: string })[]): Task[] {
  if (!inputs.length) return [];
  const mem = tasksMemory();
  const projectOf = new Map<string, string>();
  for (const t of mem.tasks) if (!t.deleted_at) projectOf.set(t.id, t.project_id);
  const rows: Task[] = [];
  const depRows: TaskDependencyRow[] = [];
  const events: TaskStatusEvent[] = [];
  for (const input of inputs) {
    if (input.wbs_code === undefined) throw new Error("createTasksBulk needs wbs_code");
    const parentId = input.parent_id ?? null;
    if (parentId && projectOf.get(parentId) !== input.project_id) {
      throw new Error("invalid_parent");
    }
    const row = buildTaskRow(input, input.wbs_code || null, input.id);
    if (projectOf.has(row.id)) throw new Error("duplicate_task_id");
    projectOf.set(row.id, row.project_id);
    const deps = (input.dependencies ?? []).map((d) => dependencyRow(row.id, d));
    depRows.push(...deps);
    row.dependencies = deps.map(depView);
    events.push({
      id: crypto.randomUUID(),
      org_id: row.org_id,
      project_id: row.project_id,
      task_id: row.id,
      from_status: null,
      to_status: row.status,
      changed_at: row.updated_at,
      changed_by: input.actor?.id ?? null,
      changed_by_name: input.actor?.name ?? null,
    });
    rows.push(row);
  }
  pushAll(mem.tasks, rows);
  pushAll(mem.dependencies, depRows);
  pushAll(mem.statusEvents, events);
  touch("task_dependencies");
  touch("task_checklist_items");
  touch("task_status_events");
  touch("tasks");
  return rows;
}

/** push(...rows) overflows the call stack past ~100k arguments. */
function pushAll<T>(target: T[], rows: readonly T[]) {
  for (let i = 0; i < rows.length; i += 10_000) {
    target.push(...rows.slice(i, i + 10_000));
  }
}

/**
 * updateTask for many tasks (schedule import, 1.27.0): for each entry in
 * order, the same change updateTask(id, patch) makes (fields, version,
 * updated_at, links, status event), with the store indexed once instead of
 * scanned per task. Ids that are not live tasks are skipped, as updateTask
 * reports not_found. A checklist in a patch is not supported here.
 */
export function updateTasksBulk(
  entries: readonly { id: string; patch: Partial<Task> }[],
  meta?: { actor?: TaskStatusActor | null }
): Task[] {
  if (!entries.length) return [];
  const mem = tasksMemory();
  const byId = new Map<string, Task>();
  for (const t of mem.tasks) if (!t.deleted_at) byId.set(t.id, t);
  const wanted = new Set(entries.map((e) => e.id));
  // getTask refreshes the read-model links and checklist before a write.
  const deps = new Map<string, TaskDependencyRow[]>();
  for (const d of mem.dependencies) {
    if (!wanted.has(d.task_id)) continue;
    const list = deps.get(d.task_id);
    if (list) list.push(d);
    else deps.set(d.task_id, [d]);
  }
  const checks = new Map<string, TaskChecklistItem[]>();
  for (const c of mem.checklist) {
    if (!wanted.has(c.task_id)) continue;
    const list = checks.get(c.task_id);
    if (list) list.push(c);
    else checks.set(c.task_id, [c]);
  }
  const refreshed = new Set<string>();
  const newLinks = new Map<string, TaskDependency[]>();
  const out: Task[] = [];
  for (const { id, patch } of entries) {
    const task = byId.get(id);
    if (!task) continue;
    if (!refreshed.has(id)) {
      refreshed.add(id);
      task.dependencies = (deps.get(id) ?? []).map(depView);
      task.checklist = (checks.get(id) ?? []).map((c) => ({ id: c.id, text: c.text, done: c.done }));
    }
    const cleaned = Object.fromEntries(
      Object.entries(patch).filter(([, v]) => v !== undefined)
    ) as Partial<Task>;
    const withQty = applyQtyProgress(task, cleaned);
    const { dependencies, checklist, ...rest } = withQty;
    if (checklist) throw new Error("updateTasksBulk does not set checklists");
    const fromStatus = task.status;
    const toStatus =
      rest.status !== undefined ? (rest.status as TaskStatus) : fromStatus;
    Object.assign(task, rest, {
      version: task.version + 1,
      updated_at: new Date().toISOString(),
    });
    if (dependencies) newLinks.set(id, dependencies);
    if (toStatus !== fromStatus) {
      mem.statusEvents.push({
        id: crypto.randomUUID(),
        org_id: task.org_id,
        project_id: task.project_id,
        task_id: task.id,
        from_status: fromStatus,
        to_status: toStatus,
        changed_at: task.updated_at,
        changed_by: meta?.actor?.id ?? null,
        changed_by_name: meta?.actor?.name ?? null,
      });
      touch("task_status_events");
    }
    out.push(task);
  }
  if (newLinks.size) {
    // setTaskDependencies per task: drop the task's rows, append the new ones.
    const keep = mem.dependencies.filter((d) => !newLinks.has(d.task_id));
    const added: TaskDependencyRow[] = [];
    for (const [taskId, list] of newLinks) {
      const rows = list.map((d) => dependencyRow(taskId, d));
      added.push(...rows);
      const task = byId.get(taskId);
      if (task) task.dependencies = rows.map(depView);
    }
    mem.dependencies.length = 0;
    pushAll(mem.dependencies, keep);
    pushAll(mem.dependencies, added);
    touch("task_dependencies");
  }
  touch("tasks");
  return out;
}

/** Depth-first WBS order for nested tasks. Orphans (missing parent) stay at root. */
export function orderTasksTree(rows: Task[]): { task: Task; depth: number }[] {
  const byParent = new Map<string | null, Task[]>();
  for (const t of rows) {
    const key = t.parent_id;
    const list = byParent.get(key) ?? [];
    list.push(t);
    byParent.set(key, list);
  }
  const out: { task: Task; depth: number }[] = [];
  const seen = new Set<string>();
  function walk(parentId: string | null, depth: number) {
    for (const t of byParent.get(parentId) ?? []) {
      out.push({ task: t, depth });
      seen.add(t.id);
      walk(t.id, depth + 1);
    }
  }
  walk(null, 0);
  for (const t of rows) {
    if (!seen.has(t.id)) out.push({ task: t, depth: 0 });
  }
  return out;
}

export function createTasksFromTemplate(input: {
  org_id: string;
  project_id: string;
  tasks: { title: string; duration_days: number }[];
  start_date: string | null;
}) {
  let cursor = 0;
  const created: Task[] = [];
  for (const t of input.tasks) {
    const start = addDays(input.start_date, cursor);
    const end = addDays(start, t.duration_days);
    const row: Task = {
      id: crypto.randomUUID(),
      org_id: input.org_id,
      project_id: input.project_id,
      title: t.title,
      description: "",
      status: "todo",
      priority: "medium",
      assignee_id: null,
      assignee_name: null,
      start_date: start,
      end_date: end,
      baseline_start: start,
      baseline_due: end,
      ball_in_court_id: null,
      ball_in_court_name: null,
      date_locked: false,
      progress: 0,
      parent_id: null,
      wbs_code: `${created.length + 1}`,
      dependencies: [],
      checklist: [],
      version: 1,
      deleted_at: null,
      updated_at: new Date().toISOString(),
    };
    tasksMemory().tasks.push(row);
    if (created.length) {
      setTaskDependencies(row.id, [
        {
          depends_on_task_id: created[created.length - 1]!.id,
          type: "FS",
          lag_days: 0,
        },
      ]);
    }
    setTaskChecklist(row.id, []);
    recordTaskStatusChange({
      task: row,
      from_status: null,
      to_status: row.status,
      actor: null,
      changed_at: row.updated_at,
    });
    created.push(row);
    cursor += t.duration_days;
  }
  if (created.length) touch("tasks");
  return created;
}

function attachTaskChildren(task: Task) {
  task.dependencies = listTaskDependencies(task.id);
  task.checklist = listTaskChecklist(task.id);
  return task;
}

function groupByTaskId<T extends { task_id: string }>(rows: T[]) {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const list = map.get(row.task_id);
    if (list) list.push(row);
    else map.set(row.task_id, [row]);
  }
  return map;
}

function attachTaskChildrenBatched(tasks: Task[]): Task[] {
  if (tasks.length <= 1) return tasks.map(attachTaskChildren);
  const mem = tasksMemory();
  const deps = groupByTaskId(mem.dependencies);
  const checks = groupByTaskId(mem.checklist);
  for (const task of tasks) {
    task.dependencies = (deps.get(task.id) ?? []).map(depView);
    task.checklist = (checks.get(task.id) ?? []).map((c) => ({
      id: c.id,
      text: c.text,
      done: c.done,
    }));
  }
  return tasks;
}

export function listTasks(projectId: string) {
  return attachTaskChildrenBatched(
    tasksMemory().tasks.filter((t) => t.project_id === projectId && !t.deleted_at)
  );
}

export function listAllTasks() {
  return attachTaskChildrenBatched(
    tasksMemory().tasks.filter((t) => !t.deleted_at)
  );
}

/** One pass over live tasks, grouped for portfolio KPI rows. */
export function groupTasksByProject(tasks: Task[]) {
  const map = new Map<string, Task[]>();
  for (const task of tasks) {
    const list = map.get(task.project_id);
    if (list) list.push(task);
    else map.set(task.project_id, [task]);
  }
  return map;
}

export function getTask(id: string) {
  const task =
    tasksMemory().tasks.find((t) => t.id === id && !t.deleted_at) ?? null;
  return task ? attachTaskChildren(task) : null;
}

/** Title only (no child rows attached): cheap lookups for activity text. */
export function getTaskTitle(id: string): string | null {
  return tasksMemory().tasks.find((t) => t.id === id)?.title ?? null;
}

export function getTaskIncludingDeleted(id: string) {
  return tasksMemory().tasks.find((t) => t.id === id) ?? null;
}

export type DeleteBlockReason =
  | "not_found"
  | "already_deleted"
  | "has_children"
  | "date_locked"
  | "time_bar"
  | "contract";

/** Soft-delete is allowed only for ordinary live tasks with no children. */
export function deleteBlockReason(taskId: string): DeleteBlockReason | null {
  const task = getTaskIncludingDeleted(taskId);
  if (!task) return "not_found";
  if (task.deleted_at) return "already_deleted";
  if (task.date_locked) return "date_locked";
  if (task.is_time_bar) return "time_bar";
  if (task.contract_id || task.auto_generated) return "contract";
  const hasChildren = tasksMemory().tasks.some(
    (t) => t.parent_id === taskId && !t.deleted_at
  );
  if (hasChildren) return "has_children";
  return null;
}

export function canSafelyDeleteTask(taskId: string) {
  return deleteBlockReason(taskId) === null;
}

export function deleteTask(
  id: string,
  expectedVersion?: number
): { ok: true; task: Task } | { ok: false; error: string; task?: Task } {
  const task = getTask(id);
  if (!task) {
    const gone = getTaskIncludingDeleted(id);
    return gone
      ? { ok: false, error: "already_deleted", task: gone }
      : { ok: false, error: "not_found" };
  }
  if (isStaleVersion(task.version, expectedVersion)) {
    return { ok: false, error: "conflict", task };
  }
  const blocked = deleteBlockReason(id);
  if (blocked) return { ok: false, error: blocked, task };
  task.deleted_at = new Date().toISOString();
  task.version += 1;
  task.updated_at = new Date().toISOString();
  touch("tasks");
  return { ok: true, task };
}

/** Soft-delete ignoring children (import undo). Contract / time-bar still blocked. */
export function forceSoftDeleteImportedTask(id: string) {
  const task = getTaskIncludingDeleted(id);
  if (!task) return { ok: false as const, error: "not_found" as const };
  if (task.deleted_at) return { ok: true as const, task };
  if (task.date_locked)
    return { ok: false as const, error: "date_locked" as const, task };
  if (task.is_time_bar)
    return { ok: false as const, error: "time_bar" as const, task };
  if (task.contract_id || task.auto_generated) {
    return { ok: false as const, error: "contract" as const, task };
  }
  task.deleted_at = new Date().toISOString();
  task.version += 1;
  task.updated_at = new Date().toISOString();
  touch("tasks");
  return { ok: true as const, task };
}

export function wouldNestUnderDescendant(
  taskId: string,
  newParentId: string | null
): boolean {
  if (!newParentId) return false;
  if (newParentId === taskId) return true;
  const mem = tasksMemory().tasks;
  const byId = new Map(mem.map((t) => [t.id, t]));
  let cur = byId.get(newParentId);
  const seen = new Set<string>();
  while (cur) {
    if (cur.id === taskId) return true;
    if (seen.has(cur.id)) break;
    seen.add(cur.id);
    cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
  }
  return false;
}

export function restoreTask(
  id: string
): { ok: true; task: Task } | { ok: false; error: string; task?: Task } {
  const task = getTaskIncludingDeleted(id);
  if (!task) return { ok: false, error: "not_found" };
  if (!task.deleted_at) return { ok: true, task };
  task.deleted_at = null;
  task.version += 1;
  task.updated_at = new Date().toISOString();
  touch("tasks");
  return { ok: true, task };
}

function writeWbs(id: string, code: string) {
  const row = tasksMemory().tasks.find((t) => t.id === id && !t.deleted_at);
  if (!row) return;
  if (trimWbs(row.wbs_code) === code) return;
  row.wbs_code = code;
  row.updated_at = new Date().toISOString();
}

function assignDescendantWbs(parentId: string, parentCode: string) {
  const kids = tasksMemory().tasks.filter(
    (t) => t.parent_id === parentId && !t.deleted_at
  );
  kids.sort((a, b) => {
    const wa = trimWbs(a.wbs_code);
    const wb = trimWbs(b.wbs_code);
    if (wa && wb) return wa.localeCompare(wb, undefined, { numeric: true });
    return 0;
  });
  kids.forEach((child, i) => {
    const code = `${parentCode}.${i + 1}`;
    writeWbs(child.id, code);
    assignDescendantWbs(child.id, code);
  });
}

/** Move a task. When auto WBS is on, assign next sibling under the new parent and recompute descendants. */
export function reparentTask(
  id: string,
  parentId: string | null,
  expectedVersion?: number,
  opts?: { autoWbs?: boolean }
): { ok: true; task: Task } | { ok: false; error: string; task?: Task } {
  const task = getTask(id);
  if (!task) return { ok: false, error: "not_found" };
  const auto = opts?.autoWbs !== false;
  const patch: Partial<Task> = { parent_id: parentId };
  if (auto) {
    const siblings = listTasks(task.project_id).filter(
      (t) => t.parent_id === parentId && t.id !== id
    );
    const parentCode = parentId
      ? (getTask(parentId)?.wbs_code ?? null)
      : null;
    patch.wbs_code = nextSiblingCode(siblings, parentCode);
  }
  const result = updateTask(id, patch, expectedVersion);
  if (!result.ok) return result;
  if (auto && result.task.wbs_code) {
    assignDescendantWbs(result.task.id, result.task.wbs_code);
  }
  touch("tasks");
  return { ok: true, task: getTask(id) ?? result.task };
}

/** Persist outline WBS on live tasks that have an empty code. Does not overwrite imports. */
export function fillEmptyWbsCodes(projectId?: string): { updated: number } {
  const live = tasksMemory().tasks.filter(
    (t) => !t.deleted_at && (!projectId || t.project_id === projectId)
  );
  const byProject = new Map<string, typeof live>();
  for (const t of live) {
    const list = byProject.get(t.project_id) ?? [];
    list.push(t);
    byProject.set(t.project_id, list);
  }
  let updated = 0;
  for (const rows of byProject.values()) {
    const planned = plannedOutlineCodes(rows);
    for (const t of rows) {
      if (trimWbs(t.wbs_code)) continue;
      const code = planned.get(t.id);
      if (!code) continue;
      writeWbs(t.id, code);
      updated += 1;
    }
  }
  if (updated) touch("tasks");
  return { updated };
}

export function updateTask(
  id: string,
  patch: Partial<Task>,
  expectedVersion?: number,
  meta?: { actor?: TaskStatusActor | null }
): { ok: true; task: Task } | { ok: false; error: string; task?: Task } {
  const task = getTask(id);
  if (!task) return { ok: false, error: "not_found" };
  if (isStaleVersion(task.version, expectedVersion)) {
    return { ok: false, error: "conflict", task };
  }
  const cleaned = Object.fromEntries(
    Object.entries(patch).filter(([, v]) => v !== undefined)
  ) as Partial<Task>;
  const withQty = applyQtyProgress(task, cleaned);
  const { dependencies, checklist, ...rest } = withQty;
  const fromStatus = task.status;
  const toStatus =
    rest.status !== undefined ? (rest.status as TaskStatus) : fromStatus;
  Object.assign(task, rest, {
    version: task.version + 1,
    updated_at: new Date().toISOString(),
  });
  if (dependencies) setTaskDependencies(id, dependencies);
  if (checklist) setTaskChecklist(id, checklist);
  if (toStatus !== fromStatus) {
    recordTaskStatusChange({
      task,
      from_status: fromStatus,
      to_status: toStatus,
      actor: meta?.actor ?? null,
      changed_at: task.updated_at,
    });
    syncEpisodeOnStatusChange(task, fromStatus, toStatus, meta?.actor ?? null);
  }
  touch("tasks");
  return { ok: true, task };
}

export const CLEAR_OVERDUE_FLAG = {
  overdue_flag_reason: null,
  overdue_flagged_by: null,
  overdue_flagged_by_name: null,
  overdue_flagged_at: null,
} satisfies Partial<Task>;

/** Predecessor ids (for CPM / lookups). */
export function predecessorIds(task: Pick<Task, "dependencies">): string[] {
  return (Array.isArray(task.dependencies) ? task.dependencies : []).map(
    (d) => d.depends_on_task_id
  );
}

/** What a date change records when no reason was needed (no baseline yet, 1.33). */
export const DRAFT_DATE_REASON = "Changed before the first baseline";

export type DateChangeError =
  | "not_found"
  | "conflict"
  | "date_locked"
  | "reason_required"
  | "invalid_range"
  | "unchanged";

/**
 * Move a task's start/due dates. The first time dates are set they become the
 * baseline; any later change to a dated task needs a reason and is recorded
 * in `task_date_changes`.
 */
export function changeTaskDates(input: {
  taskId: string;
  start_date: string | null;
  end_date: string | null;
  /**
   * Part-day times (1.25, "HH:MM"; null = the day's start / end). Absent =
   * keep the task's times, so a whole-day move of a part-day task keeps them.
   */
  start_time?: string | null;
  end_time?: string | null;
  reason?: string | null;
  source: TaskDateChangeSource;
  actor: { id: string; name: string };
  expectedVersion?: number;
}):
  | { ok: true; task: Task; before: Task; change: TaskDateChange }
  | { ok: false; error: DateChangeError; task?: Task } {
  const task = getTask(input.taskId);
  if (!task) return { ok: false, error: "not_found" };
  if (isStaleVersion(task.version, input.expectedVersion)) {
    return { ok: false, error: "conflict", task };
  }
  if (task.date_locked) return { ok: false, error: "date_locked", task };
  const start = input.start_date || null;
  const end = input.end_date || null;
  const startTime = start ? (input.start_time === undefined ? (task.start_time ?? null) : input.start_time || null) : null;
  const endTime = end ? (input.end_time === undefined ? (task.end_time ?? null) : input.end_time || null) : null;
  if (start && end && end < start) {
    return { ok: false, error: "invalid_range", task };
  }
  if (start && end && start === end && startTime && endTime && endTime <= startTime) {
    return { ok: false, error: "invalid_range", task };
  }
  if (
    start === task.start_date &&
    end === task.end_date &&
    startTime === (task.start_time ?? null) &&
    endTime === (task.end_time ?? null)
  ) {
    return { ok: false, error: "unchanged", task };
  }
  const reason = (input.reason ?? "").trim();
  const hadDates = Boolean(task.start_date || task.end_date);
  // A reason is asked once the project has a baseline (1.33): while a
  // programme is still being drafted, dates move freely, as in Project.
  const needsReason = hadDates && projectHasBaseline(task.project_id);
  if (needsReason && !reason) return { ok: false, error: "reason_required", task };

  const before = { ...task };
  withBaseline(task);
  const patch: Partial<Task> = {
    start_date: start,
    end_date: end,
    ...CLEAR_OVERDUE_FLAG,
  };
  // Times only when the task has or gets them, so whole-day rows stay as they were.
  if (startTime || task.start_time) patch.start_time = startTime;
  if (endTime || task.end_time) patch.end_time = endTime;
  if (task.baseline_start == null && task.baseline_due == null) {
    patch.baseline_start = start;
    patch.baseline_due = end;
  }
  Object.assign(task, patch, {
    version: task.version + 1,
    updated_at: new Date().toISOString(),
  });
  const change: TaskDateChange = {
    id: crypto.randomUUID(),
    org_id: task.org_id,
    project_id: task.project_id,
    task_id: task.id,
    old_start: before.start_date,
    old_due: before.end_date,
    new_start: start,
    new_due: end,
    ...(before.start_time || before.end_time || startTime || endTime
      ? {
          old_start_time: before.start_time ?? null,
          old_due_time: before.end_time ?? null,
          new_start_time: startTime,
          new_due_time: endTime,
        }
      : {}),
    reason: reason || (hadDates ? DRAFT_DATE_REASON : "Dates first set"),
    source: input.source,
    changed_by: input.actor.id,
    changed_by_name: input.actor.name,
    changed_at: task.updated_at,
  };
  tasksMemory().dateChanges.push(change);
  touch("tasks");
  touch("task_date_changes");
  return { ok: true, task, before, change };
}

export function listDateChanges(taskId: string) {
  return tasksMemory()
    .dateChanges.filter((c) => c.task_id === taskId)
    .sort((a, b) => b.changed_at.localeCompare(a.changed_at));
}

/** Record a real status transition. No-op when from === to. */
export function recordTaskStatusChange(input: {
  task: Pick<Task, "id" | "org_id" | "project_id">;
  from_status: TaskStatus | null;
  to_status: TaskStatus;
  actor?: TaskStatusActor | null;
  changed_at?: string;
}): TaskStatusEvent | null {
  if (input.from_status === input.to_status) return null;
  // Never enqueue events for tasks not in RAM — upsert would FK-poison flush.
  const parent = tasksMemory().tasks.find((t) => t.id === input.task.id);
  if (!parent || parent.deleted_at) return null;
  const event: TaskStatusEvent = {
    id: crypto.randomUUID(),
    org_id: input.task.org_id,
    project_id: input.task.project_id,
    task_id: input.task.id,
    from_status: input.from_status,
    to_status: input.to_status,
    changed_at: input.changed_at ?? new Date().toISOString(),
    changed_by: input.actor?.id ?? null,
    changed_by_name: input.actor?.name ?? null,
  };
  tasksMemory().statusEvents.push(event);
  touch("task_status_events");
  return event;
}

/** Oldest first (CFD / throughput). */
export function listStatusEvents(taskId: string) {
  return tasksMemory()
    .statusEvents.filter((e) => e.task_id === taskId)
    .sort((a, b) => a.changed_at.localeCompare(b.changed_at));
}

/** Newest first (drawer / activity). */
export function listTaskStatusEvents(taskId: string) {
  return listStatusEvents(taskId).slice().reverse();
}

/** Oldest first for a project (CFD / burnup). */
export function listProjectStatusEvents(projectId: string) {
  return tasksMemory()
    .statusEvents.filter((e) => e.project_id === projectId)
    .sort((a, b) => a.changed_at.localeCompare(b.changed_at));
}

export const listProjectTaskStatusEvents = listProjectStatusEvents;

/** Best-effort timestamp for a single historical status event. */
export function backfillStatusChangedAt(
  task: Pick<Task, "status" | "actual_finish" | "updated_at">
): string {
  if (task.status === "done" && task.actual_finish) {
    return `${task.actual_finish}T12:00:00.000Z`;
  }
  return task.updated_at;
}

/**
 * Best-effort: one event per task that has none yet.
 * Timestamp from actual_finish (done) else updated_at; from_status null.
 */
export function backfillTaskStatusEvents(opts?: {
  force?: boolean;
}): { inserted: number } {
  if (!opts?.force && isSeeded(STATUS_EVENTS_BACKFILL_FLAG)) {
    return { inserted: 0 };
  }
  const mem = tasksMemory();
  const have = new Set(mem.statusEvents.map((e) => e.task_id));
  let inserted = 0;
  for (const task of mem.tasks) {
    if (task.deleted_at) continue;
    if (have.has(task.id)) continue;
    mem.statusEvents.push({
      id: crypto.randomUUID(),
      org_id: task.org_id,
      project_id: task.project_id,
      task_id: task.id,
      from_status: null,
      to_status: task.status,
      changed_at: backfillStatusChangedAt(task),
      changed_by: null,
      changed_by_name: null,
    });
    inserted += 1;
  }
  if (inserted) touch("task_status_events");
  markSeeded(STATUS_EVENTS_BACKFILL_FLAG);
  return { inserted };
}

export function addComment(input: {
  task_id: string;
  author_id: string;
  author_name: string;
  body: string;
  /** Top comment of the thread when this is a reply. */
  parent_id?: string | null;
  /** Restores keep the original time; new comments use now. */
  created_at?: string;
}) {
  const mentions = parseMentionIds(input.body);
  const row: TaskComment = {
    id: crypto.randomUUID(),
    task_id: input.task_id,
    author_id: input.author_id,
    author_name: input.author_name,
    body: input.body,
    mentions,
    created_at: input.created_at ?? new Date().toISOString(),
    parent_id: input.parent_id ?? null,
    pinned_at: null,
    pinned_by: null,
    pinned_by_name: null,
  };
  tasksMemory().comments.push(row);
  touch("task_comments");
  return row;
}

/**
 * Pin or unpin a comment as a key decision. Returns the row and whether it
 * changed (pinning a pinned comment keeps who pinned it first).
 */
export function setCommentPinned(
  commentId: string,
  pinned: boolean,
  actor: { id: string; name: string },
  at: string = new Date().toISOString()
): { comment: TaskComment; changed: boolean } | null {
  const row = tasksMemory().comments.find((c) => c.id === commentId);
  if (!row) return null;
  if (Boolean(row.pinned_at) === pinned) return { comment: row, changed: false };
  row.pinned_at = pinned ? at : null;
  row.pinned_by = pinned ? actor.id : null;
  row.pinned_by_name = pinned ? actor.name : null;
  touch("task_comments");
  return { comment: row, changed: true };
}

export function addStatusUpdate(input: {
  task: Pick<Task, "id" | "org_id" | "project_id">;
  pulse: TaskPulse;
  summary: string;
  author: { id: string; name: string };
  created_at?: string;
  /** An entry on an At risk / Blocked episode (1.46.0). */
  episode?: { id: string; target: string | null; kind: EpisodeEntryKind } | null;
  /** A fixed id (boot backfills that every worker may run). */
  id?: string;
}): TaskStatusUpdate {
  const row: TaskStatusUpdate = {
    id: input.id ?? crypto.randomUUID(),
    org_id: input.task.org_id,
    project_id: input.task.project_id,
    task_id: input.task.id,
    pulse: input.pulse,
    summary: input.summary,
    author_id: input.author.id,
    author_name: input.author.name,
    created_at: input.created_at ?? new Date().toISOString(),
    ...(input.episode
      ? {
          episode_id: input.episode.id,
          target_date: input.episode.target,
          entry_kind: input.episode.kind,
        }
      : {}),
  };
  tasksMemory().statusUpdates.push(row);
  touch("task_status_updates");
  return row;
}

/** Newest first (same moment: the one written last first). */
export function listStatusUpdates(taskId: string): TaskStatusUpdate[] {
  return tasksMemory()
    .statusUpdates.map((u, i) => ({ u, i }))
    .filter(({ u }) => u.task_id === taskId)
    .sort((a, b) => b.u.created_at.localeCompare(a.u.created_at) || b.i - a.i)
    .map(({ u }) => u);
}

/** Every pulse on a project's tasks, oldest first (.pmtu backups). */
export function listProjectStatusUpdates(projectId: string): TaskStatusUpdate[] {
  return tasksMemory()
    .statusUpdates.filter((u) => u.project_id === projectId)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

// ---------------------------------------------------------- risk episodes

/** The open At risk / Blocked episode on a task, if any (1.46.0). */
export function getOpenEpisode(taskId: string): TaskRiskEpisode | null {
  return (
    tasksMemory().riskEpisodes.find((e) => e.task_id === taskId && e.closed_on == null) ??
    null
  );
}

export function getEpisode(id: string): TaskRiskEpisode | null {
  return tasksMemory().riskEpisodes.find((e) => e.id === id) ?? null;
}

/** A task's episodes, newest first. */
export function listTaskEpisodes(taskId: string): TaskRiskEpisode[] {
  return tasksMemory()
    .riskEpisodes.filter((e) => e.task_id === taskId)
    .sort((a, b) => b.opened_at.localeCompare(a.opened_at));
}

/** A project's episodes, oldest first. */
export function listProjectEpisodes(projectId: string): TaskRiskEpisode[] {
  return tasksMemory()
    .riskEpisodes.filter((e) => e.project_id === projectId)
    .sort((a, b) => a.since.localeCompare(b.since) || a.opened_at.localeCompare(b.opened_at));
}

/** Every open episode (the reminder job). */
export function listOpenEpisodes(): TaskRiskEpisode[] {
  return tasksMemory().riskEpisodes.filter((e) => e.closed_on == null);
}

export function openEpisode(input: {
  task: Pick<Task, "id" | "org_id" | "project_id" | "status">;
  level: EpisodeLevel;
  since: string;
  target: string | null;
  source: EpisodeSource;
  actor: TaskStatusActor | null;
  /** Status before Blocked replaced it (defaults to the task's status). */
  prior_status?: TaskStatus | null;
  opened_at?: string;
  /** A fixed id (boot backfills that every worker may run). */
  id?: string;
}): TaskRiskEpisode {
  const row: TaskRiskEpisode = {
    id: input.id ?? crypto.randomUUID(),
    org_id: input.task.org_id,
    project_id: input.task.project_id,
    task_id: input.task.id,
    level: input.level,
    since: input.since,
    target: input.target,
    target_moves: 0,
    source: input.source,
    prior_status:
      input.prior_status !== undefined
        ? input.prior_status
        : input.task.status === "blocked"
          ? null
          : input.task.status,
    opened_by: input.actor?.id ?? null,
    opened_by_name: input.actor?.name ?? null,
    opened_at: input.opened_at ?? new Date().toISOString(),
    closed_on: null,
    closed_at: null,
    closed_by: null,
    closed_by_name: null,
    close_reason: null,
    heads_up_on: null,
    reminded_on: null,
    reminder_count: 0,
  };
  tasksMemory().riskEpisodes.push(row);
  touch("task_risk_episodes");
  return row;
}

export function patchEpisode(
  id: string,
  patch: Partial<Omit<TaskRiskEpisode, "id" | "org_id" | "project_id" | "task_id">>
): TaskRiskEpisode | null {
  const row = getEpisode(id);
  if (!row) return null;
  Object.assign(row, patch);
  touch("task_risk_episodes");
  return row;
}

export function closeEpisode(
  id: string,
  input: { reason: EpisodeCloseReason; actor: TaskStatusActor | null; at?: string }
): TaskRiskEpisode | null {
  const at = input.at ?? new Date().toISOString();
  return patchEpisode(id, {
    closed_on: astDay(at),
    closed_at: at,
    closed_by: input.actor?.id ?? null,
    closed_by_name: input.actor?.name ?? null,
    close_reason: input.reason,
  });
}

/**
 * Something other than a person flagged the task (a late delivery): open an
 * At risk episode with no target, so the task panel asks for one and the
 * report lists it. An open episode just gets the note.
 */
export function flagAtRiskEpisode(
  task: Task,
  input: { source: EpisodeSource; note: string; actor?: TaskStatusActor | null }
): TaskRiskEpisode | null {
  if (task.deleted_at || task.status === "done" || task.status === "cancelled" || task.status === "na") {
    return null;
  }
  const author = input.actor ?? { id: "system", name: "EdgeProjects" };
  const open = getOpenEpisode(task.id);
  if (open) {
    addStatusUpdate({
      task,
      pulse: open.level,
      summary: input.note,
      author,
      episode: { id: open.id, target: open.target, kind: "note" },
    });
    return open;
  }
  const ep = openEpisode({
    task,
    level: "at_risk",
    since: astDay(new Date()),
    target: null,
    source: input.source,
    actor: input.actor ?? null,
  });
  addStatusUpdate({
    task,
    pulse: "at_risk",
    summary: input.note,
    author,
    episode: { id: ep.id, target: null, kind: "open" },
  });
  return ep;
}

let episodeSyncSuppressed = 0;

/**
 * Run `fn` (an episode's own status change) without the status hook
 * opening or closing episodes behind it.
 */
export function withoutEpisodeSync<T>(fn: () => T): T {
  episodeSyncSuppressed += 1;
  try {
    return fn();
  } finally {
    episodeSyncSuppressed -= 1;
  }
}

/**
 * "Blocked" is one thing (1.46.0): a status change made anywhere (board,
 * table, Gantt, import) keeps the task's episode in step.
 * - Done / Cancelled / N/A end any open episode.
 * - Blocked opens a Blocked episode (no note or target yet: the task panel
 *   asks), or raises an open At risk one to Blocked.
 * - Leaving Blocked for To do / In progress ends a Blocked episode.
 * Each move adds an entry, so the episode's history and the report say
 * what happened. The task panel's own Health changes run without this.
 */
export function syncEpisodeOnStatusChange(
  task: Task,
  from: TaskStatus,
  to: TaskStatus,
  actor: TaskStatusActor | null
) {
  if (episodeSyncSuppressed > 0 || from === to || task.deleted_at) return;
  const open = getOpenEpisode(task.id);
  const author = actor ?? { id: "system", name: "EdgeProjects" };
  const finished = to === "done" || to === "cancelled" || to === "na";
  if (open && finished) {
    closeEpisode(open.id, { reason: to as EpisodeCloseReason, actor });
    addStatusUpdate({
      task,
      pulse: "on_track",
      summary: `Ended: ${CLOSE_REASON_LABEL[to as EpisodeCloseReason]}.`,
      author,
      episode: { id: open.id, target: open.target, kind: "close" },
    });
    task.at_risk = false;
    return;
  }
  if (to === "blocked") {
    if (open) {
      if (open.level === "blocked") return;
      patchEpisode(open.id, { level: "blocked", prior_status: from });
      addStatusUpdate({
        task,
        pulse: "blocked",
        summary: "Status set to Blocked.",
        author,
        episode: { id: open.id, target: open.target, kind: "level" },
      });
    } else {
      const ep = openEpisode({
        task,
        level: "blocked",
        since: astDay(new Date()),
        target: null,
        source: "status",
        actor,
        prior_status: from,
      });
      addStatusUpdate({
        task,
        pulse: "blocked",
        summary: "Status set to Blocked.",
        author,
        episode: { id: ep.id, target: null, kind: "open" },
      });
    }
    task.at_risk = true;
    return;
  }
  if (from === "blocked" && open && open.level === "blocked") {
    closeEpisode(open.id, { reason: "status", actor });
    addStatusUpdate({
      task,
      pulse: "on_track",
      summary: `Ended: status changed to ${to === "todo" ? "To do" : "In progress"}.`,
      author,
      episode: { id: open.id, target: open.target, kind: "close" },
    });
    task.at_risk = false;
  }
}

/** Every comment on a set of tasks, oldest first (.pmtu backups). */
export function listCommentsForTasks(taskIds: Set<string>): TaskComment[] {
  return tasksMemory()
    .comments.filter((c) => taskIds.has(c.task_id))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

export function getComment(id: string) {
  return tasksMemory().comments.find((c) => c.id === id) ?? null;
}

export function listComments(taskId: string) {
  return tasksMemory().comments.filter((c) => c.task_id === taskId);
}

/** Keep denormalized assignee/author labels in sync when an admin renames a user. */
export function renameUserDisplayNamesInTasks(
  userId: string,
  full_name: string
) {
  let tasksTouched = 0;
  let commentsTouched = 0;
  const mem = tasksMemory();
  for (const task of mem.tasks) {
    if (task.assignee_id === userId && task.assignee_name !== full_name) {
      task.assignee_name = full_name;
      tasksTouched += 1;
    }
  }
  for (const comment of mem.comments) {
    let changed = false;
    if (comment.author_id === userId && comment.author_name !== full_name) {
      comment.author_name = full_name;
      changed = true;
    }
    if (comment.pinned_by === userId && comment.pinned_by_name !== full_name) {
      comment.pinned_by_name = full_name;
      changed = true;
    }
    if (changed) commentsTouched += 1;
  }
  let updatesTouched = 0;
  for (const u of mem.statusUpdates) {
    if (u.author_id === userId && u.author_name !== full_name) {
      u.author_name = full_name;
      updatesTouched += 1;
    }
  }
  let episodesTouched = 0;
  for (const e of mem.riskEpisodes) {
    let changed = false;
    if (e.opened_by === userId && e.opened_by_name !== full_name) {
      e.opened_by_name = full_name;
      changed = true;
    }
    if (e.closed_by === userId && e.closed_by_name !== full_name) {
      e.closed_by_name = full_name;
      changed = true;
    }
    if (changed) episodesTouched += 1;
  }
  if (tasksTouched) touch("tasks");
  if (commentsTouched) touch("task_comments");
  if (updatesTouched) touch("task_status_updates");
  if (episodesTouched) touch("task_risk_episodes");
  return tasksTouched + commentsTouched + updatesTouched + episodesTouched;
}

export function _seedTasks(rows: Task[]) {
  if (skipDemoSeed("demo.projects")) return;
  const { tasks } = tasksMemory();
  for (const raw of rows) {
    if (tasks.some((t) => t.id === raw.id)) continue;
    const row = withBaseline({ ...raw });
    const deps = row.dependencies ?? [];
    const checks = row.checklist ?? [];
    row.dependencies = [];
    row.checklist = [];
    tasks.push(row);
    setTaskDependencies(row.id, deps);
    setTaskChecklist(row.id, checks);
  }
}
