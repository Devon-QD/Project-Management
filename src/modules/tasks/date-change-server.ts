/**
 * A task date change, done the same way from every caller: the drawer and
 * Gantt (`changeTaskDatesAction`), knock-on shifts (`shiftSuccessorsAction`),
 * what-if Apply and split edits (`editTaskSegmentsAction`).
 *
 * A split task's pieces move with it and keep their pauses in working days
 * (lib/schedule/segments.ts `fitSegmentsToDates`), so the dates stored are
 * the pieces' first start and last finish. Unsplit tasks are unchanged: the
 * dates asked for are stored as they are.
 *
 * No "server-only" marker so unit tests can load it; it writes the audit
 * log, so a client import fails the build anyway.
 */
import { logAudit } from "@/lib/audit/log";
import type { SessionPayload } from "@/lib/auth/session";
import { emitEvent } from "@/lib/events/emit";
import {
  fitSegmentsToDates,
  sameSegments,
  segmentDayTest,
  type TaskSegment,
} from "@/lib/schedule/segments";
import { taskWorkCalendar } from "@/modules/schedule/import/store";
import { listTaskSegments, setTaskSegments } from "@/modules/schedule/segments-store";
import {
  changeTaskDates,
  type Task,
  type TaskDateChangeSource,
} from "@/modules/tasks/store";

type DateChangeOk = Extract<ReturnType<typeof changeTaskDates>, { ok: true }>;

/** "Does this task work on this day": its calendar, else the project's. */
export function taskDayTest(task: Pick<Task, "project_id" | "calendar_id">) {
  return segmentDayTest(taskWorkCalendar(task.project_id, task.calendar_id));
}

/**
 * Change a task's dates; a split task's pieces follow. `segments` (split
 * edits, what-if Apply of a levelling split) sets the pieces outright
 * instead; the dates must then be their span.
 */
export function changeTaskDatesWithSegments(input: {
  task: Task;
  start_date: string | null;
  end_date: string | null;
  /** Part-day times (1.25); absent = keep the task's. */
  start_time?: string | null;
  end_time?: string | null;
  reason?: string | null;
  source: TaskDateChangeSource;
  actor: { id: string; name: string };
  expectedVersion?: number;
  segments?: readonly TaskSegment[] | null;
}):
  | (DateChangeOk & { segments: { before: TaskSegment[]; after: TaskSegment[] } | null })
  | Exclude<ReturnType<typeof changeTaskDates>, { ok: true }> {
  const before = listTaskSegments(input.task.id);
  let start = input.start_date;
  let end = input.end_date;
  let after: TaskSegment[] | null = null;
  if (input.segments) {
    after = [...input.segments];
  } else if (before.length && start) {
    const fit = fitSegmentsToDates(
      before,
      { start: input.task.start_date, finish: input.task.end_date },
      { start, finish: end },
      taskDayTest(input.task)
    );
    if (fit) {
      start = fit.start;
      end = fit.finish;
      after = fit.segments;
    }
  } else if (before.length && !start) {
    // Dates cleared: a task with no dates has no pieces.
    after = [];
  }
  const res = changeTaskDates({
    taskId: input.task.id,
    start_date: start,
    end_date: end,
    ...(input.start_time !== undefined ? { start_time: input.start_time } : {}),
    ...(input.end_time !== undefined ? { end_time: input.end_time } : {}),
    reason: input.reason,
    source: input.source,
    actor: input.actor,
    expectedVersion: input.expectedVersion,
  });
  if (!res.ok) return res;
  if (after && !sameSegments(before, after)) {
    setTaskSegments(res.task, after);
    return { ...res, segments: { before, after } };
  }
  return { ...res, segments: null };
}

/** Audit + event for a date change (one row; a split task's pieces go with it). */
export async function auditDateChange(
  session: SessionPayload,
  res: DateChangeOk & { segments?: { before: TaskSegment[]; after: TaskSegment[] } | null }
) {
  const { task, before, change } = res;
  const pieces = (list: TaskSegment[]) =>
    list.map((s) => ({ start: s.start, finish: s.finish, reason: s.reason ?? null }));
  await logAudit({
    session,
    org_id: session.org_id,
    action: "dates_changed",
    entity_type: "task",
    entity_id: task.id,
    entity_label: task.title,
    project_id: task.project_id,
    before_data: {
      start_date: before.start_date,
      end_date: before.end_date,
      ...(before.start_time || before.end_time || task.start_time || task.end_time
        ? { start_time: before.start_time ?? null, end_time: before.end_time ?? null }
        : {}),
      baseline_start: before.baseline_start ?? null,
      baseline_due: before.baseline_due ?? null,
      ...(res.segments ? { segments: pieces(res.segments.before) } : {}),
    },
    after_data: {
      start_date: task.start_date,
      end_date: task.end_date,
      ...(before.start_time || before.end_time || task.start_time || task.end_time
        ? { start_time: task.start_time ?? null, end_time: task.end_time ?? null }
        : {}),
      baseline_start: task.baseline_start ?? null,
      baseline_due: task.baseline_due ?? null,
      reason: change.reason,
      source: change.source,
      ...(res.segments ? { segments: pieces(res.segments.after) } : {}),
    },
    changed_fields: [
      ...["start_date", "end_date"].filter(
        (k) => before[k as "start_date"] !== task[k as "start_date"]
      ),
      ...(["start_time", "end_time"] as const).filter((k) => (before[k] ?? null) !== (task[k] ?? null)),
      ...(res.segments ? ["segments"] : []),
    ],
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "task.dates_changed",
    entity_type: "task",
    entity_id: task.id,
    project_id: task.project_id,
    payload: {
      old_start: change.old_start,
      old_due: change.old_due,
      new_start: change.new_start,
      new_due: change.new_due,
      reason: change.reason,
    },
  });
}
