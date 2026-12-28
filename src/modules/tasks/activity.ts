/**
 * Task drawer activity (1.11.0): one timeline that interleaves what people
 * wrote (comments, replies, status pulses) with what changed (date moves,
 * status changes, audited edits). Pure functions only, so the server action
 * and the drawer share them and unit tests need no database.
 *
 * Status pulse and the at-risk flag
 * ---------------------------------
 * `tasks.at_risk` stays the one source of truth for "this task is at risk":
 * the Gantt filter, My Work, the field calendar and generated reports all read
 * it. A pulse keeps it in step instead of adding a second meaning:
 *   - posting At risk or Blocked turns the flag on;
 *   - posting On track turns it off (also clearing a flag a late delivery set;
 *     the pulse is the person's audited judgement that it is back on track).
 * Blocked does not change the workflow status (To do / In progress / Blocked):
 * status changes run predecessor checks and feed the flow charts, so they stay
 * a separate, deliberate choice.
 * When something else moves the flag after the latest pulse (a late delivery
 * flags the task), the header pill follows the flag; see `currentPulse`.
 */
import {
  inputRequestLastActivity,
  type InputRequest,
} from "@/modules/input-requests/model";
import { formatLag } from "@/lib/schedule/part-day";
import { STATUS_LABEL } from "@/modules/schedule/gantt-model";
import { EPISODE_NOTE_MAX, type TaskRiskEpisode } from "@/modules/tasks/episodes";
import type {
  DependencyType,
  Task,
  TaskComment,
  TaskDateChange,
  TaskStatus,
  TaskStatusEvent,
  TaskStatusUpdate,
} from "@/modules/tasks/store";

export const TASK_PULSES = ["on_track", "at_risk", "blocked"] as const;
export type TaskPulse = (typeof TASK_PULSES)[number];

export const PULSE_LABEL: Record<TaskPulse, string> = {
  on_track: "On track",
  at_risk: "At risk",
  blocked: "Blocked",
};

/** A pulse's note: the same limit as an episode entry's (1.46.0; was 280). */
export const PULSE_SUMMARY_MAX = EPISODE_NOTE_MAX;

export function isTaskPulse(v: unknown): v is TaskPulse {
  return typeof v === "string" && (TASK_PULSES as readonly string[]).includes(v);
}

/** At risk and Blocked keep `tasks.at_risk` on; On track clears it. */
export function pulseSetsAtRisk(pulse: TaskPulse): boolean {
  return pulse !== "on_track";
}

/** Newest pulse (ties: last written wins). */
export function latestPulse(
  updates: TaskStatusUpdate[]
): TaskStatusUpdate | null {
  let best: TaskStatusUpdate | null = null;
  for (const u of updates) {
    if (!best || u.created_at >= best.created_at) best = u;
  }
  return best;
}

export type PulseView = {
  pulse: TaskPulse;
  /** The pulse the pill is based on (null when only the flag is set). */
  update: TaskStatusUpdate | null;
  /** "flag": the at-risk flag moved after the latest pulse, and wins. */
  source: "pulse" | "flag";
};

/**
 * What the header pill shows. The latest pulse, unless the at-risk flag has
 * moved since: a flag set later (late delivery) shows At risk; a flag cleared
 * some other way hides a stale At risk / Blocked pill rather than claiming
 * On track for someone.
 */
export function currentPulse(
  task: Pick<Task, "at_risk">,
  latest: TaskStatusUpdate | null
): PulseView | null {
  const flagged = task.at_risk === true;
  if (latest && pulseSetsAtRisk(latest.pulse) === flagged) {
    return { pulse: latest.pulse, update: latest, source: "pulse" };
  }
  if (flagged) return { pulse: "at_risk", update: latest, source: "flag" };
  return null;
}

/**
 * Why a flagged task is at risk, in a few words for badges and the Gantt
 * hover card: the latest pulse when it agrees with the flag, otherwise a
 * late delivery (the only other thing that sets the flag). Null when the
 * task is not flagged.
 */
export function atRiskReason(
  task: Pick<Task, "at_risk">,
  latest: TaskStatusUpdate | null
): string | null {
  if (task.at_risk !== true) return null;
  const view = currentPulse(task, latest);
  if (view?.source === "pulse") {
    return view.pulse === "blocked" ? "blocked (status pulse)" : "status pulse";
  }
  return "late delivery";
}

// ---------------------------------------------------------------- threads

export type CommentThread = {
  comment: TaskComment;
  /** Oldest first, so a conversation reads top to bottom. */
  replies: TaskComment[];
  /** Newest time in the thread (the comment or its latest reply). */
  lastActivity: string;
};

/**
 * The top comment of the thread that `commentId` belongs to (itself when it
 * is top level). Replies are one level deep: replying to a reply files the
 * new reply under the same top comment. Unknown ids come back unchanged.
 */
export function threadRootId(
  comments: Pick<TaskComment, "id" | "parent_id">[],
  commentId: string
): string {
  const byId = new Map(comments.map((c) => [c.id, c]));
  let cur = byId.get(commentId);
  if (!cur) return commentId;
  const seen = new Set<string>();
  while (cur.parent_id && byId.has(cur.parent_id) && !seen.has(cur.id)) {
    seen.add(cur.id);
    cur = byId.get(cur.parent_id)!;
  }
  return cur.id;
}

/** Group comments into one-level threads. A reply whose parent is gone shows on its own. */
export function threadComments(comments: TaskComment[]): CommentThread[] {
  const byId = new Map(comments.map((c) => [c.id, c]));
  const threads = new Map<string, CommentThread>();
  const top: TaskComment[] = [];
  const replies: TaskComment[] = [];
  for (const c of comments) {
    if (c.parent_id && byId.has(c.parent_id) && c.parent_id !== c.id) {
      replies.push(c);
    } else {
      top.push(c);
    }
  }
  for (const c of top) {
    threads.set(c.id, { comment: c, replies: [], lastActivity: c.created_at });
  }
  for (const r of replies) {
    const thread = threads.get(threadRootId(comments, r.id));
    if (!thread) {
      // A loop in parent ids: show it on its own rather than lose it.
      threads.set(r.id, { comment: r, replies: [], lastActivity: r.created_at });
      continue;
    }
    thread.replies.push(r);
    if (r.created_at > thread.lastActivity) thread.lastActivity = r.created_at;
  }
  for (const t of threads.values()) {
    t.replies.sort((a, b) => a.created_at.localeCompare(b.created_at));
  }
  return [...threads.values()];
}

/** Pinned comments (replies too), most recently pinned first. */
export function keyDecisions(comments: TaskComment[]): TaskComment[] {
  return comments
    .filter((c) => Boolean(c.pinned_at))
    .sort((a, b) => (b.pinned_at ?? "").localeCompare(a.pinned_at ?? ""));
}

// ---------------------------------------------------------------- timeline

/** An audited edit, already described in words for the timeline. */
export type TimelineChange = {
  id: string;
  at: string;
  actor_name: string | null;
  title: string;
  details: string[];
};

export type TimelineItem =
  | { kind: "thread"; id: string; at: string; thread: CommentThread }
  | { kind: "date"; id: string; at: string; change: TaskDateChange }
  | { kind: "status"; id: string; at: string; event: TaskStatusEvent }
  | { kind: "pulse"; id: string; at: string; update: TaskStatusUpdate }
  | { kind: "request"; id: string; at: string; request: InputRequest }
  | { kind: "change"; id: string; at: string; change: TimelineChange };

export type TimelineFilter = "all" | "comments" | "changes";

export const TIMELINE_FILTERS: { key: TimelineFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "comments", label: "Comments" },
  { key: "changes", label: "Changes" },
];

export type TaskActivity = {
  comments: TaskComment[];
  dateChanges: TaskDateChange[];
  statusEvents: TaskStatusEvent[];
  statusUpdates: TaskStatusUpdate[];
  /** Flag blocker / Request input (1.12.0); absent before then. */
  inputRequests?: InputRequest[];
  changes: TimelineChange[];
  /** At risk / Blocked episodes, newest first (1.46.0). */
  episodes?: TaskRiskEpisode[];
};

const KIND_ORDER: Record<TimelineItem["kind"], number> = {
  request: 0,
  pulse: 1,
  thread: 2,
  date: 3,
  status: 4,
  change: 5,
};

/**
 * Newest first. A comment thread sits at its latest activity, so a new reply
 * brings its thread back to the top; an input request likewise moves up when
 * it is answered, acknowledged or cancelled. Same-moment items keep a fixed
 * order (request, pulse, comment, dates, status, other edits): a blocking
 * request and the Blocked pulse it posts read question first.
 */
export function buildTimeline(a: TaskActivity): TimelineItem[] {
  const items: TimelineItem[] = [
    ...threadComments(a.comments).map(
      (thread): TimelineItem => ({
        kind: "thread",
        id: `comment-${thread.comment.id}`,
        at: thread.lastActivity,
        thread,
      })
    ),
    ...a.dateChanges.map(
      (change): TimelineItem => ({
        kind: "date",
        id: `date-${change.id}`,
        at: change.changed_at,
        change,
      })
    ),
    ...a.statusEvents.map(
      (event): TimelineItem => ({
        kind: "status",
        id: `status-${event.id}`,
        at: event.changed_at,
        event,
      })
    ),
    ...a.statusUpdates.map(
      (update): TimelineItem => ({
        kind: "pulse",
        id: `pulse-${update.id}`,
        at: update.created_at,
        update,
      })
    ),
    ...(a.inputRequests ?? []).map(
      (request): TimelineItem => ({
        kind: "request",
        id: `request-${request.id}`,
        at: inputRequestLastActivity(request),
        request,
      })
    ),
    ...a.changes.map(
      (change): TimelineItem => ({
        kind: "change",
        id: `change-${change.id}`,
        at: change.at,
        change,
      })
    ),
  ];
  return items.sort(
    (x, y) =>
      y.at.localeCompare(x.at) ||
      KIND_ORDER[x.kind] - KIND_ORDER[y.kind] ||
      x.id.localeCompare(y.id)
  );
}

/**
 * Comments = what people wrote (threads, input requests and status pulses).
 * Changes = what changed (pulses, date moves, status changes, other edits).
 * A pulse is both: someone's words and a change of state. An input request
 * is a conversation, so it sits with the comments.
 */
export function inTimelineFilter(item: TimelineItem, filter: TimelineFilter) {
  if (filter === "all") return true;
  if (item.kind === "pulse") return true;
  if (filter === "comments") return item.kind === "thread" || item.kind === "request";
  return item.kind !== "thread" && item.kind !== "request";
}

export function filterTimeline(items: TimelineItem[], filter: TimelineFilter) {
  return items.filter((i) => inTimelineFilter(i, filter));
}

export function timelineCounts(items: TimelineItem[]) {
  return {
    all: items.length,
    comments: items.filter((i) => inTimelineFilter(i, "comments")).length,
    changes: items.filter((i) => inTimelineFilter(i, "changes")).length,
  };
}

// ---------------------------------------------------------------- audit rows

/** The audit_log columns the timeline reads. */
export type TaskAuditRow = {
  id: string;
  occurred_at: string;
  actor_name: string | null;
  action: string;
  /** "change" | "action" | "event" | "auth" | "system" (absent in memory mode). */
  source?: string | null;
  changed_fields: string[] | null;
  before_data: Record<string, unknown> | null;
  after_data: Record<string, unknown> | null;
};

/** Shown elsewhere in the timeline, or not task history at all. */
const SKIP_ACTIONS = new Set([
  "create", // the first status event says "Created as …"
  "dates_changed", // task_date_changes
  "status_pulse", // task_status_updates
  "permission_denied", // a security event, not a change to the task
  "commented",
]);

/** Fields a plain "update" row may list that the timeline shows another way or not at all. */
const QUIET_FIELDS = new Set([
  "id",
  "org_id",
  "project_id",
  "version",
  "updated_at",
  "extra",
  "sort_order",
  "status", // status events
  "start_date", // date changes
  "end_date",
  "baseline_start",
  "baseline_due",
  "overdue_flag_reason", // overdue_flagged / overdue_flag_cleared rows
  "overdue_flagged_by",
  "overdue_flagged_by_name",
  "overdue_flagged_at",
  "assignee_id", // the name says it
  "ball_in_court_id",
]);

export const TASK_FIELD_LABEL: Record<string, string> = {
  title: "Title",
  description: "Description",
  priority: "Priority",
  at_risk: "At risk",
  assignee_name: "Assignee",
  ball_in_court_name: "Ball in court",
  progress: "Progress",
  qty_planned: "Planned qty",
  qty_measured: "Measured qty",
  qty_unit: "Quantity unit",
  wbs_code: "WBS",
  milestone: "Milestone",
  calendar_id: "Calendar",
  constraint_type: "Constraint",
  constraint_date: "Constraint date",
  deadline: "Deadline",
  cost_amount: "Fixed cost",
  cost_code_id: "Cost code",
  actual_start: "Actual start",
  actual_finish: "Actual finish",
  estimate_hours: "Estimate",
  effort_type: "Effort type",
  effort_driven: "Effort driven",
  work_hours: "Work",
  production_rate: "Production rate",
  parent_id: "Parent",
  dependencies: "Predecessors",
  checklist: "Checklist",
  custom_fields: "Custom fields",
  roadmap_horizon: "Roadmap horizon",
  target_quarter: "Target quarter",
  deleted_at: "Deleted",
  date_locked: "Dates locked",
  schedule_mode: "Scheduling",
  leveling_delay: "Levelling delay",
  level_priority: "Levelling priority",
  inactive: "Inactive",
};

/** Fields whose values are long, ids or lists: name them, don't print them. */
const NAME_ONLY = new Set([
  "description",
  "calendar_id",
  "cost_code_id",
  "checklist",
  "custom_fields",
  "deleted_at",
]);

function fieldLabel(field: string) {
  return TASK_FIELD_LABEL[field] ?? field.replace(/_/g, " ");
}

function fmtValue(field: string, v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (field === "progress" && typeof v === "number") return `${v}%`;
  if ((field === "estimate_hours" || field === "work_hours") && typeof v === "number") {
    return `${v} h`;
  }
  if (typeof v === "string") return v.length > 60 ? `${v.slice(0, 59)}…` : v;
  if (typeof v === "number") return String(v);
  return "…";
}

type DepLike = {
  depends_on_task_id: string;
  type?: DependencyType | string | null;
  lag_days?: number | null;
  lag_unit?: string | null;
  lag_hours?: number | null;
};

function asDeps(v: unknown): DepLike[] | null {
  if (!Array.isArray(v)) return null;
  return v.filter(
    (d): d is DepLike =>
      Boolean(d) && typeof (d as DepLike).depends_on_task_id === "string"
  );
}

/** "FS", "SS+2d", "FF−3d", "FS+4h" (a negative lag is a lead). */
export function linkLabel(type: string | null | undefined, lag: number | null | undefined, hours?: number | null) {
  const t = type || "FS";
  if (hours != null && Number.isFinite(hours)) return hours ? `${t}${formatLag({ lag_unit: "h", lag_hours: hours })}` : t;
  const n = Number.isFinite(lag) ? Math.trunc(lag as number) : 0;
  return n > 0 ? `${t}+${n}d` : n < 0 ? `${t}−${-n}d` : t;
}

/** As `linkLabel`, for a stored link: an elapsed lag keeps its unit ("FS+3ed"). */
function depLabel(d: Parameters<typeof formatLag>[0] & { type?: string | null }) {
  return d.lag_unit === "ed" || d.lag_unit === "eh"
    ? `${d.type || "FS"}${formatLag(d)}`
    : linkLabel(d.type, d.lag_days, d.lag_unit === "h" ? d.lag_hours : null);
}

/** Added / removed / retyped predecessor links between two dependency lists. */
export function describeDependencyDiff(
  before: unknown,
  after: unknown,
  titleOf: (taskId: string) => string | null
): string[] {
  const a = asDeps(before);
  const b = asDeps(after);
  if (!a || !b) return [];
  const name = (id: string) => `“${titleOf(id) ?? "a removed task"}”`;
  const prev = new Map(a.map((d) => [d.depends_on_task_id, d]));
  const next = new Map(b.map((d) => [d.depends_on_task_id, d]));
  const out: string[] = [];
  for (const [id, d] of next) {
    const old = prev.get(id);
    const now = depLabel(d);
    if (!old) out.push(`Added ${name(id)} (${now})`);
    else {
      const was = depLabel(old);
      if (was !== now) out.push(`${name(id)}: ${was} → ${now}`);
    }
  }
  for (const id of prev.keys()) {
    if (!next.has(id)) out.push(`Removed ${name(id)}`);
  }
  return out;
}

function fieldDetails(
  fields: string[],
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
  titleOf: (taskId: string) => string | null
): string[] {
  const out: string[] = [];
  for (const f of fields) {
    if (f === "dependencies") {
      const diff = describeDependencyDiff(before?.[f], after?.[f], titleOf);
      out.push(...(diff.length ? diff : ["Predecessors changed"]));
      continue;
    }
    if (f === "parent_id") {
      const from = before?.[f];
      const to = after?.[f];
      const t = (v: unknown) =>
        typeof v === "string" ? `“${titleOf(v) ?? "another task"}”` : "top level";
      out.push(`Parent: ${t(from)} → ${t(to)}`);
      continue;
    }
    const label = fieldLabel(f);
    if (NAME_ONLY.has(f) || !before || !after || !(f in before) || !(f in after)) {
      out.push(`${label} changed`);
      continue;
    }
    out.push(`${label}: ${fmtValue(f, before[f])} → ${fmtValue(f, after[f])}`);
  }
  return out;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/**
 * One audit_log row on a task, in words, or null when the timeline shows it
 * another way (date moves, status changes, pulses) or it is not history
 * (permission denials, domain-event echoes).
 */
export function describeTaskAudit(
  row: TaskAuditRow,
  titleOf: (taskId: string) => string | null = () => null
): TimelineChange | null {
  if (row.source && !["change", "action"].includes(row.source)) return null;
  const action = row.action.startsWith("task.") ? row.action.slice(5) : row.action;
  if (SKIP_ACTIONS.has(action)) return null;
  const before = row.before_data ?? null;
  const after = row.after_data ?? null;
  const fields = (row.changed_fields ?? []).filter((f) => !QUIET_FIELDS.has(f));
  const base = { id: row.id, at: row.occurred_at, actor_name: row.actor_name };

  switch (action) {
    case "update": {
      if (!fields.length) return null;
      const names = fields.map((f) => fieldLabel(f).toLowerCase());
      const list =
        names.length <= 2
          ? names.join(" and ")
          : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
      return {
        ...base,
        title: `Changed ${list}`,
        details: fieldDetails(fields, before, after, titleOf),
      };
    }
    case "dependencies_changed": {
      const diff = describeDependencyDiff(
        before?.dependencies,
        after?.dependencies,
        titleOf
      );
      return { ...base, title: "Changed predecessors", details: diff };
    }
    case "assignee_changed":
      return {
        ...base,
        title: "Changed the assignee",
        details: [
          `${str(before?.assignee_name) ?? "Unassigned"} → ${str(after?.assignee_name) ?? "Unassigned"}`,
        ],
      };
    case "ball_in_court_changed":
      return {
        ...base,
        title: "Changed ball in court",
        details: [
          `${str(before?.ball_in_court_name) ?? "Assignee"} → ${str(after?.ball_in_court_name) ?? "Assignee"}`,
        ],
      };
    case "overdue_flagged": {
      const reason = str(after?.overdue_flag_reason);
      return {
        ...base,
        title: "Marked overdue",
        details: reason ? [`“${reason}”`] : [],
      };
    }
    case "overdue_flag_cleared":
      return { ...base, title: "Cleared the overdue flag", details: [] };
    case "dependency_override": {
      const reason = str(after?.reason);
      const to = str(after?.status);
      const toLabel = to ? (STATUS_LABEL[to as TaskStatus] ?? to) : null;
      return {
        ...base,
        title: "Overrode waiting predecessors",
        details: [
          ...(toLabel ? [`Moved to ${toLabel}`] : []),
          ...(reason ? [`“${reason}”`] : []),
        ],
      };
    }
    case "resources_changed": {
      const rows = Array.isArray(after?.assignments)
        ? (after!.assignments as { resource_name?: unknown; units?: unknown }[])
        : null;
      return {
        ...base,
        title: "Changed resources",
        details: rows
          ? rows.length
            ? rows.map((r) => {
                const units = typeof r.units === "number" ? ` at ${Math.round(r.units * 100)}%` : "";
                return `${str(r.resource_name) ?? "Resource"}${units}`;
              })
            : ["No resources"]
          : [],
      };
    }
    case "timephased_changed": {
      const rows = Array.isArray(after?.assignments)
        ? (after!.assignments as { resource_name?: unknown; work_hours?: unknown; typed_days?: unknown }[])
        : [];
      const prev = Array.isArray(before?.assignments)
        ? (before!.assignments as { work_hours?: unknown }[])
        : [];
      const hrs = (v: unknown) => (typeof v === "number" ? `${Math.round(v * 100) / 100} h` : "—");
      const contours = Array.isArray(after?.contours) ? (after!.contours as unknown[]).map(String) : [];
      return {
        ...base,
        title: "Changed hours by day",
        details: [
          ...rows.map((r, i) => {
            const typed = typeof r.typed_days === "number" && r.typed_days > 0 ? ` (${r.typed_days} typed day${r.typed_days === 1 ? "" : "s"})` : "";
            return `${str(r.resource_name) ?? "Resource"}: ${hrs(prev[i]?.work_hours)} → ${hrs(r.work_hours)}${typed}`;
          }),
          ...contours.map((c) => `Contour · ${c}`),
          ...(typeof after?.reset === "number" ? ["Reset to contour"] : []),
        ],
      };
    }
    case "delete":
      return { ...base, title: "Deleted the task", details: [] };
    case "restore":
      return { ...base, title: "Restored the task", details: [] };
    default: {
      const words = action.replace(/[._]/g, " ").trim();
      return {
        ...base,
        title: words ? words[0]!.toUpperCase() + words.slice(1) : "Changed",
        details: fields.length ? fieldDetails(fields, before, after, titleOf) : [],
      };
    }
  }
}

// ---------------------------------------------------------------- labels

export const DATE_SOURCE_LABEL: Record<string, string> = {
  drawer: "task panel",
  table: "task table",
  board: "board",
  gantt: "Gantt",
  dependency: "successor shift",
  "what-if": "what-if / levelling",
  usage: "usage grid",
  auto: "automatic scheduling",
};
