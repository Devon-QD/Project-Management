"use server";

/**
 * Split tasks: every change to a task's pieces goes through
 * `editTaskSegmentsAction` (schedule.edit, audited). The maths is
 * lib/schedule/segments.ts; when the pieces move the task's finish (or
 * start), the date change goes through the same audited path as any other
 * (`changeTaskDatesWithSegments`), with its knock-on preview.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import { hasPermission, requirePermission } from "@/lib/permissions/check";
import { canWriteProject } from "@/lib/permissions/project-acl";
import { projectStatusDate } from "@/modules/schedule/part-day-server";
import {
  addPause,
  joinPieces,
  movePiece,
  MAX_PAUSE_DAYS,
  normalizeSegments,
  piecesOf,
  rescheduleRemaining,
  sameSegments,
  segmentGaps,
  segmentWorkDays,
  workBetween,
  type SegmentGap,
  type SegmentResult,
  type TaskSegment,
} from "@/lib/schedule/segments";
import { requireSession } from "@/modules/auth/actions";
import { listTaskSegments, setTaskSegments } from "@/modules/schedule/segments-store";
import {
  auditDateChange,
  changeTaskDatesWithSegments,
  taskDayTest,
} from "@/modules/tasks/date-change-server";
import { rescheduleProject } from "@/modules/schedule/auto-reschedule";
import { planSuccessorShifts } from "@/modules/tasks/dependencies";
import { getTask, listTasks, type Task } from "@/modules/tasks/store";

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2027-02-01");
const reason = z.string().trim().max(300).nullish();

const opSchema = z.discriminatedUnion("kind", [
  /** Gantt "Split here" and the drawer's "Add a pause": pause from `from` for `days` working days. */
  z.object({ kind: z.literal("pause"), from: isoDay, days: z.number().int().min(1).max(MAX_PAUSE_DAYS), reason }),
  /** Remove the pause before piece `index`; the later work moves in. */
  z.object({ kind: z.literal("join"), index: z.number().int().min(1).max(100) }),
  /**
   * Drag piece `index` by `days` working days, or so it starts on `to` (the
   * Gantt sends the day it was dropped on; the server counts working days on
   * the task's own calendar). Back against its neighbour joins them.
   */
  z.object({
    kind: z.literal("move"),
    index: z.number().int().min(1).max(100),
    days: z.number().int().min(-MAX_PAUSE_DAYS).max(MAX_PAUSE_DAYS).optional(),
    to: isoDay.optional(),
  }),
  /** Change why the task paused before piece `index`. */
  z.object({ kind: z.literal("reason"), index: z.number().int().min(1).max(100), reason }),
  /** "Reschedule remaining work": the work left after the status date becomes a new piece. */
  z.object({ kind: z.literal("reschedule"), reason }),
  /** Join every piece (the pauses go; the task keeps its work and finishes sooner). */
  z.object({ kind: z.literal("unsplit") }),
]);

const editSchema = z.object({
  taskId: z.string().min(1),
  version: z.number().int().min(1),
  op: opSchema,
});

export type SegmentOp = z.infer<typeof opSchema>;

export type TaskSegmentsView = {
  segments: TaskSegment[];
  gaps: SegmentGap[];
  /** Working days of work (the task's duration). */
  workDays: number;
  /** The project's status date (1.35), else today: "Reschedule remaining work" moves what is left after it. */
  statusDate: string;
  /** schedule.edit on this project. */
  canEdit: boolean;
};

export type EditTaskSegmentsResult =
  | {
      ok: true;
      task: Task;
      view: TaskSegmentsView;
      /** Successors the new finish would push (same preview as a date change). */
      successorShifts: { id: string; title: string; from: { start: string | null; end: string | null }; to: { start: string; end: string }; via: string; locked: boolean }[];
    }
  | { ok: false; error: string; task?: Task };

function viewOf(task: Task, canEdit: boolean): TaskSegmentsView {
  const works = taskDayTest(task);
  const segments = listTaskSegments(task.id);
  const pieces = piecesOf({ start: task.start_date, finish: task.end_date }, segments, works);
  return {
    segments,
    gaps: segmentGaps(segments, works),
    workDays: segmentWorkDays(pieces, works),
    statusDate: projectStatusDate(task.project_id),
    canEdit,
  };
}

export async function getTaskSegmentsAction(taskId: string): Promise<TaskSegmentsView | null> {
  const session = await requireSession();
  await reloadSqlCollections(new Set(["tasks", "task_segments"]));
  const task = getTask(taskId);
  if (!task || task.org_id !== session.org_id) return null;
  await requirePermission(session, "schedule.view", { projectId: task.project_id });
  const canEdit =
    hasPermission(session, "schedule.edit", { projectId: task.project_id }) &&
    canWriteProject(session, task.project_id);
  return viewOf(task, canEdit);
}

const DATE_ERROR: Record<string, string> = {
  conflict: "Someone else changed this task. Reload and try again.",
  date_locked: "This task's dates are locked.",
  invalid_range: "The finish would be before the start.",
  reason_required: "Give a reason.",
  not_found: "Task not found.",
};

/** Words for the audit row and the task's date history. */
function opWords(op: SegmentOp, before: TaskSegment[], after: SegmentResult): string {
  const why = "reason" in op && op.reason ? `: ${op.reason}` : "";
  switch (op.kind) {
    case "pause":
      return `Split: paused from ${op.from} for ${op.days} working day${op.days === 1 ? "" : "s"}${why}`;
    case "join":
      return "Split: pause removed, pieces joined";
    case "move": {
      const days = op.days ?? 0;
      return after.segments.length < before.length
        ? "Split: pieces joined"
        : days >= 0
          ? `Split: piece ${op.index + 1} moved ${days} working day${days === 1 ? "" : "s"} later`
          : `Split: piece ${op.index + 1} moved ${-days} working day${days === -1 ? "" : "s"} earlier`;
    }
    case "reason":
      return `Split: pause reason changed${why}`;
    case "reschedule":
      return `Remaining work rescheduled after the status date${why}`;
    case "unsplit":
      return "Split removed: pieces joined";
  }
}

/**
 * Change a task's pieces: add a pause, join pieces, drag a piece, change a
 * pause's reason, reschedule the remaining work, or join everything. One
 * audited action (schedule.edit); the dates follow the pieces.
 */
export async function editTaskSegmentsAction(input: {
  taskId: string;
  version: number;
  op: SegmentOp;
}): Promise<EditTaskSegmentsResult> {
  const session = await requireSession();
  const parsed = editSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the split." };
  }
  const { taskId, version, op } = parsed.data;
  await reloadSqlCollections(new Set(["tasks", "task_dependencies", "task_segments", "schedule_calendars"]), {
    force: true,
  });
  const task = getTask(taskId);
  if (!task || task.org_id !== session.org_id) return { ok: false, error: "Task not found." };
  await requirePermission(session, "schedule.edit", {
    projectId: task.project_id,
    entityType: "task",
    entityId: task.id,
  });
  if (!canWriteProject(session, task.project_id)) {
    return { ok: false, error: "You can view this project but not change its schedule." };
  }
  if (task.version !== version) return { ok: false, error: DATE_ERROR.conflict!, task };
  if (task.date_locked) return { ok: false, error: DATE_ERROR.date_locked!, task };
  if (task.milestone) return { ok: false, error: "A milestone has no duration to split.", task };

  const works = taskDayTest(task);
  const before = listTaskSegments(task.id);
  const dates = { start: task.start_date, finish: task.end_date };
  let next: SegmentResult | { error: string };
  switch (op.kind) {
    case "pause":
      next = addPause(dates, before, { from: op.from, days: op.days, reason: op.reason, source: "manual" }, works);
      break;
    case "join":
      next = joinPieces(before, op.index, works);
      break;
    case "move": {
      const piece = normalizeSegments(before, works)[op.index];
      if (!piece) {
        // Not split, or no such piece: movePiece says which.
        next = movePiece(before, op.index, 0, works);
        break;
      }
      const days = op.to ? workBetween(piece.start, op.to, works) : op.days;
      if (days == null) {
        next = { error: "Say where to move the piece." };
        break;
      }
      op.days = days;
      next = movePiece(before, op.index, days, works);
      break;
    }
    case "reason": {
      const pieces = normalizeSegments(before, works);
      if (!(op.index >= 1 && op.index < pieces.length)) {
        next = { error: "Pick a pause." };
        break;
      }
      pieces[op.index] = { ...pieces[op.index]!, reason: op.reason?.trim() || null };
      next = { segments: pieces, start: pieces[0]!.start, finish: pieces[pieces.length - 1]!.finish };
      break;
    }
    case "reschedule":
      next = rescheduleRemaining(
        { ...dates, segments: before, progress: task.progress, statusDate: projectStatusDate(task.project_id), reason: op.reason },
        works
      );
      break;
    case "unsplit": {
      let cur: SegmentResult | { error: string } = { error: "The task is not split." };
      let segs = before;
      while (normalizeSegments(segs, works).length >= 2) {
        cur = joinPieces(segs, 1, works);
        if ("error" in cur) break;
        segs = cur.segments;
      }
      next = cur;
      break;
    }
  }
  if ("error" in next) return { ok: false, error: next.error, task };
  const words = opWords(op, before, next);

  const spanChanged =
    next.start !== task.start_date?.slice(0, 10) || next.finish !== (task.end_date ?? task.start_date)?.slice(0, 10);
  let saved: Task = task;
  if (spanChanged) {
    const res = changeTaskDatesWithSegments({
      task,
      start_date: next.start,
      end_date: next.finish,
      reason: words,
      source: "gantt",
      actor: { id: session.sub, name: session.full_name },
      expectedVersion: version,
      segments: next.segments,
    });
    if (!res.ok) return { ok: false, error: DATE_ERROR[res.error] ?? res.error, task: res.task };
    await auditDateChange(session, res);
    saved = res.task;
  } else if (!sameSegments(before, next.segments)) {
    setTaskSegments(task, next.segments);
  } else {
    return { ok: false, error: "Nothing to change.", task };
  }

  const pieces = (list: TaskSegment[]) =>
    list.map((x) => ({ start: x.start, finish: x.finish, reason: x.reason ?? null }));
  await logAudit({
    session,
    org_id: session.org_id,
    action: "segments_changed",
    entity_type: "task",
    entity_id: task.id,
    entity_label: task.title,
    project_id: task.project_id,
    before_data: { start_date: dates.start, end_date: dates.finish, segments: pieces(before) },
    after_data: {
      start_date: saved.start_date,
      end_date: saved.end_date,
      segments: pieces(listTaskSegments(task.id)),
      change: words,
    },
    changed_fields: ["segments", ...(spanChanged ? ["start_date", "end_date"] : [])],
  });
  // Automatic tasks after it follow its new span (and it, when it is automatic).
  if (spanChanged) {
    await rescheduleProject(task.project_id, `the split of '${task.title}' changed`, { session });
  }
  await flushPersistence(null);
  revalidatePath(`/projects/${task.project_id}/schedule`);
  const successorShifts = spanChanged && task.schedule_mode !== "auto"
    ? planSuccessorShifts(listTasks(task.project_id), task.id).map((sh) => ({
        id: sh.task.id,
        title: sh.task.title,
        from: sh.from,
        to: sh.to,
        via: sh.via.title,
        locked: sh.locked,
      }))
    : [];
  return { ok: true, task: saved, view: viewOf(saved, true), successorShifts };
}
