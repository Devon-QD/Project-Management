/**
 * Server helpers for the task activity timeline (no "server-only" marker so
 * the task actions' unit tests can load it; it reads the audit table and
 * the persistence layer, so a client import fails the build anyway).
 */
import { logAudit } from "@/lib/audit/log";
import { listEntityAudit } from "@/lib/audit/query";
import type { SessionPayload } from "@/lib/auth/session";
import { emitEvent } from "@/lib/events/emit";
import { trackTaskChanges } from "@/modules/notifications/task-change-notify";
import { queueTalk } from "@/lib/live/talk";
import { CONFLICT_MESSAGE } from "@/lib/live/types";
import { requirePermission } from "@/lib/permissions/check";
import { taskEditScopeNeeded } from "@/lib/permissions/scope";
import { reloadSqlCollections } from "@/lib/persistence/sync";
import { listTaskInputRequests } from "@/modules/input-requests/store";
import {
  PULSE_LABEL,
  describeTaskAudit,
  pulseSetsAtRisk,
  type TaskActivity,
  type TaskPulse,
  type TimelineChange,
} from "@/modules/tasks/activity";
import {
  addStatusUpdate,
  getTaskTitle,
  listComments,
  listDateChanges,
  listStatusUpdates,
  closeEpisode,
  getOpenEpisode,
  listTaskEpisodes,
  listTaskStatusEvents,
  openEpisode,
  patchEpisode,
  updateTask,
  withoutEpisodeSync,
  type Task,
  type TaskStatus,
  type TaskStatusUpdate,
} from "@/modules/tasks/store";
import {
  astDay,
  episodeDatesProblem,
  statusAfterBlocked,
  type EpisodeEntryKind,
  type EpisodeSource,
  type TaskRiskEpisode,
} from "@/modules/tasks/episodes";

/** Collections the activity timeline reads (SQL is the source of truth). */
export const ACTIVITY_COLLECTIONS = [
  "tasks",
  "task_comments",
  "task_date_changes",
  "task_status_events",
  "task_status_updates",
  "task_risk_episodes",
  "input_requests",
] as const;

/** How many audit rows the timeline looks back over. */
export const ACTIVITY_AUDIT_LIMIT = 200;

/** Audited edits on the task, in words, newest first. Never throws. */
export async function taskAuditChanges(
  orgId: string,
  taskId: string
): Promise<TimelineChange[]> {
  try {
    const rows = await listEntityAudit({
      orgId,
      entityType: "task",
      entityId: taskId,
      limit: ACTIVITY_AUDIT_LIMIT,
    });
    const out: TimelineChange[] = [];
    for (const row of rows) {
      const change = describeTaskAudit(row, getTaskTitle);
      if (change) out.push(change);
    }
    return out;
  } catch (err) {
    console.warn("[activity] task audit read failed:", (err as Error).message);
    return [];
  }
}

export async function loadTaskActivity(
  orgId: string,
  task: Pick<Task, "id">
): Promise<TaskActivity> {
  return {
    comments: listComments(task.id),
    dateChanges: listDateChanges(task.id),
    statusEvents: listTaskStatusEvents(task.id),
    statusUpdates: listStatusUpdates(task.id),
    inputRequests: listTaskInputRequests(task.id),
    changes: await taskAuditChanges(orgId, task.id),
    episodes: listTaskEpisodes(task.id),
  };
}

/** What a Health change asks for (1.46.0). */
export type HealthChange = {
  pulse: TaskPulse;
  summary: string;
  /** Opening: the day it started (default today, not in the future). */
  since?: string | null;
  /** Opening: back on track by (required unless `requireTarget` is false);
   *  later: a new date, which moves the target. */
  target?: string | null;
  /** On track from the Status list: the status to set (To do / In progress). */
  status?: TaskStatus | null;
  /** Opening a new episode needs a target (the task panel); a blocking
   *  input request may open one without (its deadline when it has one). */
  requireTarget?: boolean;
  source?: EpisodeSource;
  inputRequestId?: string;
  /** "Today" (Trinidad and Tobago), for tests. */
  today?: string;
};

type HealthFailure = {
  ok: false;
  error: "conflict" | "not_found" | "invalid";
  message: string;
  task?: Task;
};

const FINISHED: ReadonlySet<TaskStatus> = new Set(["done", "cancelled", "na"]);

/**
 * Post a Health change on `before` (the live task row, edit rights already
 * checked), as one entry on the task's At risk / Blocked episode (1.46.0):
 * - At risk / Blocked with no open episode opens one (since, target, note);
 * - on an open episode it adds a note, changes the level, or moves the
 *   target (the note is the reason);
 * - On track ends the open episode (the note says how it was fixed).
 * The task's at-risk flag follows (on while an episode is open), and so does
 * its status: Blocked while the level is Blocked, back to what it was after.
 * Version checked when the task row changes; audited and announced. Shared
 * by the task panel and blocking input requests. The caller flushes.
 */
export async function applyHealthChange(
  session: SessionPayload,
  before: Task,
  version: number,
  change: HealthChange
): Promise<
  | {
      ok: true;
      update: TaskStatusUpdate;
      task: Task;
      episode: TaskRiskEpisode | null;
    }
  | HealthFailure
> {
  const { pulse } = change;
  const summary = change.summary.trim();
  const today = change.today ?? astDay(new Date());
  const actor = { id: session.sub, name: session.full_name };
  const open = getOpenEpisode(before.id);
  const raising = pulse !== "on_track";
  // The project team hears the flag, with the note (1.54.0).
  const changeNotice = trackTaskChanges(before.project_id, [before.id]);
  const invalid = (message: string): HealthFailure => ({
    ok: false,
    error: "invalid",
    message,
    task: before,
  });
  if (raising && FINISHED.has(before.status)) {
    return invalid("This task is finished. Change its status first.");
  }
  if (change.status && (change.status === "blocked" || FINISHED.has(change.status))) {
    return invalid("Pick To do or In progress.");
  }

  // ---- What the episode becomes.
  let kind: EpisodeEntryKind;
  let target: string | null = open?.target ?? null;
  let since = open?.since ?? today;
  let moved = false;
  if (raising) {
    const wanted = change.target === undefined ? undefined : change.target || null;
    if (!open) {
      since = change.since || today;
      target = wanted ?? null;
      const problem = episodeDatesProblem({
        since,
        target,
        today,
        requireTarget: change.requireTarget !== false,
      });
      if (problem) return invalid(problem);
      kind = "open";
    } else {
      if (wanted !== undefined && wanted !== open.target) {
        if (!wanted) return invalid("Pick a back-on-track date.");
        const problem = episodeDatesProblem({ target: wanted, since: null, today });
        if (problem) return invalid(problem);
        if (wanted < open.since) return invalid("The back-on-track date can't be before the start.");
        moved = open.target != null;
        target = wanted;
      }
      kind =
        pulse !== open.level ? "level" : wanted !== undefined && wanted !== open.target ? "target" : "note";
    }
  } else {
    kind = open ? "close" : "note";
  }

  // ---- The task row: flag and status, in one versioned update.
  const patch: Partial<Task> = {};
  const wantFlag = pulseSetsAtRisk(pulse);
  const prevFlag = before.at_risk ?? null;
  if ((prevFlag === true) !== wantFlag) patch.at_risk = wantFlag;
  if (pulse === "blocked" && before.status !== "blocked") {
    patch.status = "blocked";
  } else if (pulse !== "blocked" && before.status === "blocked") {
    patch.status = change.status ?? statusAfterBlocked(open?.prior_status);
  } else if (pulse === "on_track" && change.status && change.status !== before.status) {
    patch.status = change.status;
  }
  let task = before;
  if (Object.keys(patch).length) {
    const result = withoutEpisodeSync(() =>
      updateTask(before.id, patch, version, { actor })
    );
    if (!result.ok) {
      return {
        ok: false as const,
        error: result.error === "conflict" ? ("conflict" as const) : ("not_found" as const),
        message: result.error === "conflict" ? CONFLICT_MESSAGE : "Task not found.",
        task: result.task,
      };
    }
    task = result.task;
    await logAudit({
      session,
      org_id: session.org_id,
      action: "status_pulse",
      entity_type: "task",
      entity_id: task.id,
      entity_label: task.title,
      project_id: task.project_id,
      before_data: {
        at_risk: prevFlag,
        ...(patch.status ? { status: before.status } : {}),
      },
      after_data: { at_risk: task.at_risk ?? null, pulse, ...(patch.status ? { status: task.status } : {}) },
      changed_fields: Object.keys(patch),
    });
  }

  // ---- The episode.
  let episode: TaskRiskEpisode | null = open;
  if (raising && !open) {
    episode = openEpisode({
      task: before,
      level: pulse,
      since,
      target,
      source: change.source ?? "health",
      actor,
      prior_status: before.status === "blocked" ? null : before.status,
    });
  } else if (raising && open) {
    episode = patchEpisode(open.id, {
      level: pulse,
      target,
      ...(target !== open.target
        ? { target_moves: open.target_moves + (moved ? 1 : 0), heads_up_on: null, reminded_on: null }
        : {}),
      ...(pulse === "blocked" && open.level !== "blocked" && before.status !== "blocked"
        ? { prior_status: before.status }
        : {}),
    });
  } else if (open) {
    episode = closeEpisode(open.id, { reason: "on_track", actor });
  }

  const update = addStatusUpdate({
    task,
    pulse,
    summary,
    author: actor,
    episode: episode ? { id: episode.id, target: episode.target, kind } : null,
  });
  await logAudit({
    session,
    org_id: session.org_id,
    action: "create",
    entity_type: "task_status_update",
    entity_id: update.id,
    entity_label: `${PULSE_LABEL[pulse]}: ${task.title}`,
    project_id: task.project_id,
    after_data: {
      task_id: task.id,
      pulse,
      summary,
      ...(episode
        ? {
            episode_id: episode.id,
            entry_kind: kind,
            since: episode.since,
            target: episode.target,
          }
        : {}),
      ...(change.inputRequestId ? { input_request_id: change.inputRequestId } : {}),
    },
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "task.status_pulse",
    entity_type: "task",
    entity_id: task.id,
    project_id: task.project_id,
    payload: {
      update_id: update.id,
      pulse,
      at_risk: wantFlag,
      at_risk_changed: (prevFlag === true) !== wantFlag,
      ...(episode ? { episode_id: episode.id, entry_kind: kind } : {}),
      ...(change.inputRequestId ? { input_request_id: change.inputRequestId } : {}),
    },
  });
  // Anyone with the task open sees the pulse when it is saved (1.20.0).
  queueTalk({
    kind: "pulse",
    scope: "task",
    orgId: session.org_id,
    projectId: task.project_id,
    taskId: task.id,
    entityId: update.id,
    actorId: session.sub,
    userIds: [],
  });
  await changeNotice.notify(session, { notes: { [task.id]: summary } });
  return { ok: true as const, update, task, episode };
}

/**
 * A status pulse without episode dates (blocking input requests, 1.12.0):
 * Blocked opens an episode whose target is the request's deadline, if any.
 */
export async function applyStatusPulse(
  session: SessionPayload,
  before: Task,
  version: number,
  pulse: TaskPulse,
  summary: string,
  opts: { inputRequestId?: string; target?: string | null } = {}
) {
  return applyHealthChange(session, before, version, {
    pulse,
    summary,
    requireTarget: false,
    source: opts.inputRequestId ? "input_request" : "health",
    inputRequestId: opts.inputRequestId,
    // Only an opening entry takes the deadline (if not already past); an
    // open episode keeps its date.
    target: getOpenEpisode(before.id)
      ? undefined
      : opts.target && opts.target >= astDay(new Date())
        ? opts.target
        : null,
  });
}

export function isPermissionDenied(err: unknown): boolean {
  return (
    err instanceof Error &&
    ((err as { code?: string }).code === "PERMISSION_DENIED" ||
      err.name === "PermissionDeniedError" ||
      err.message.startsWith("Permission denied"))
  );
}

export const EDIT_DENIED_MESSAGE =
  "You can view this task but not change it.";

/**
 * Same rule as editing the task's fields (tasks.edit at the task's scope, on
 * a project seat that can write). Returns a typed refusal instead of throwing
 * so the drawer can say so; the denial is still audited by requirePermission.
 */
export async function taskEditRefusal(
  session: SessionPayload,
  task: Pick<Task, "id" | "project_id" | "assignee_id" | "ball_in_court_id">
) {
  await reloadSqlCollections(new Set(["project_members"]), { force: true });
  try {
    await requirePermission(session, "tasks.edit", {
      scopeNeeded: taskEditScopeNeeded(session, task),
      projectId: task.project_id,
      entityType: "task",
      entityId: task.id,
    });
    return null;
  } catch (err) {
    if (!isPermissionDenied(err)) throw err;
    return {
      ok: false as const,
      error: "permission" as const,
      message: EDIT_DENIED_MESSAGE,
    };
  }
}
