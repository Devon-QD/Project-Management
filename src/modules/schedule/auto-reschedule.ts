/**
 * Automatic scheduling on the server (1.23): feeds a project's tasks to the
 * pure engine (lib/schedule/auto-schedule.ts) and writes each automatic
 * task's move through the audited date change (`changeTaskDatesWithSegments`
 * + `auditDateChange`, source "auto"), with a plain reason and its cause.
 *
 * Called by every action that changes an input: dates and durations, links,
 * constraint, calendar, mode, actuals and progress, delete and restore.
 * These ordinary passes follow links and constraints but never move work
 * left on tasks under way to the status date: only Update Project does
 * that, as a step the scheduler takes and can undo (1.51).
 * A project with no automatic task returns at once, so manual projects are
 * never touched.
 *
 * No "server-only" marker so unit tests can load it; it writes the audit
 * log, so a client import fails the build anyway.
 */
import { logAudit } from "@/lib/audit/log";
import type { SessionPayload } from "@/lib/auth/session";
import { reloadSqlCollections } from "@/lib/persistence/sync";
import {
  autoDayLabel,
  autoSchedule,
  linkWarnings,
  type AutoMove,
  type AutoLoop,
  type AutoScheduleInput,
  type AutoTask,
  type LinkFix,
} from "@/lib/schedule/auto-schedule";
import { cachedCalcSync, inputsDigest } from "@/lib/schedule/calc-cache";
import { cpmLinks } from "@/lib/schedule/cpm";
import { hasTimes, spanWorkMinutes, workClock } from "@/lib/schedule/part-day";
import { deadlineDate } from "@/lib/schedule/deadline";
import { countWorkingDays } from "@/lib/working-days";
import { getProject } from "@/modules/projects/store";
import { contractDeadlineDates } from "@/modules/schedule/deadlines";
import {
  memoTaskWorkCalendar,
  projectWorkCalendar,
  taskCalendarRow,
  taskWorkCalendar,
} from "@/modules/schedule/import/store";
import { projectHoursPerDay, statusMomentFor, taskHoursPerDay } from "@/modules/schedule/part-day-server";
import {
  auditDateChange,
  changeTaskDatesWithSegments,
} from "@/modules/tasks/date-change-server";
import {
  getTask,
  listTasks,
  updateTask,
  type Task,
  type TaskDateChangeSource,
} from "@/modules/tasks/store";

/** Tasks with children in this list (summaries). */
export function summaryIds(tasks: readonly Pick<Task, "id" | "parent_id">[]): Set<string> {
  const ids = new Set(tasks.map((t) => t.id));
  const out = new Set<string>();
  for (const t of tasks) if (t.parent_id && ids.has(t.parent_id)) out.add(t.parent_id);
  return out;
}

/** An automatic leaf task: the engine places it. */
export function isAutoLeaf(task: Task, tasks: readonly Task[]): boolean {
  if (task.schedule_mode !== "auto") return false;
  return !tasks.some((t) => t.parent_id === task.id && !t.deleted_at);
}

/** The engine's view of a project's tasks. */
export function autoTasksOf(projectId: string, tasks: readonly Task[]): AutoTask[] {
  const calFor = memoTaskWorkCalendar(projectId);
  const contract = contractDeadlineDates([...tasks]);
  const lagHpd = projectHoursPerDay(projectId);
  const hpdBy = new Map<string, number>();
  const hpdOf = (calendarId: string | null | undefined) => {
    const key = calendarId ?? "";
    let h = hpdBy.get(key);
    if (h == null) hpdBy.set(key, (h = taskHoursPerDay(projectId, calendarId)));
    return h;
  };
  return tasks
    .filter((t) => !t.deleted_at)
    .map((t) => ({
      id: t.id,
      title: t.title,
      parent_id: t.parent_id,
      start: t.start_date,
      finish: t.end_date,
      start_time: t.start_time ?? null,
      end_time: t.end_time ?? null,
      actual_start_time: t.actual_start_time ?? null,
      hoursPerDay: hpdOf(t.calendar_id),
      schedule_mode: t.schedule_mode ?? null,
      calendar: calFor(t.calendar_id),
      links: cpmLinks(t.dependencies, lagHpd),
      constraint_type: t.constraint_type ?? null,
      constraint_date: t.constraint_date ?? null,
      deadline: deadlineDate(t, contract),
      milestone: t.milestone ?? null,
      // An inactive task (1.45) takes no part, as N/A: its links are ignored.
      status: t.inactive ? "na" : t.status,
      progress: t.progress,
      actual_start: t.actual_start ?? null,
      actual_finish: t.actual_finish ?? null,
      date_locked: t.date_locked ?? null,
      leveling_delay: t.leveling_delay ?? null,
    }));
}

export function autoInputFor(
  projectId: string,
  tasks: readonly Task[],
  extra?: Partial<AutoScheduleInput>
): AutoScheduleInput {
  return {
    tasks: autoTasksOf(projectId, tasks),
    projectStart: getProject(projectId)?.start_date ?? null,
    projectCalendar: projectWorkCalendar(projectId),
    statusDate: statusMomentFor(projectId),
    ...extra,
  };
}

/** Broken links on this project's tasks (Gantt warning, drawer, Respect links). */
export function projectLinkWarnings(projectId: string, tasks: readonly Task[]): Record<string, LinkFix> {
  if (!tasks.some((t) => (t.dependencies?.length ?? 0) > 0)) return {};
  const input = autoInputFor(projectId, tasks);
  const engineInput = { tasks: input.tasks, projectStart: input.projectStart, statusDate: input.statusDate };
  // A whole automatic-scheduling pass (166 ms at 5,000 tasks): kept per
  // worker while its exact input is unchanged (digest ≈ 23 ms). Read-only.
  let digest: string;
  try {
    digest = inputsDigest(engineInput);
  } catch {
    return linkWarnings(engineInput);
  }
  return cachedCalcSync(projectId, "link-warnings", digest, () => linkWarnings(engineInput), {
    sizeOf: (v) => Object.keys(v as object).length * 256,
  }).value;
}

/** Has links of its own or through a summary above it. */
export function hasPredecessors(task: Task, tasks: readonly Task[]): boolean {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const seen = new Set<string>();
  let cur: Task | undefined = task;
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    if ((cur.dependencies ?? []).some((d) => byId.has(d.depends_on_task_id))) return true;
    cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
  }
  return false;
}

export type RescheduleOutcome = {
  /** Tasks the engine moved (saved, audited). */
  moved: Task[];
  moves: AutoMove[];
  loops: AutoLoop[];
  errors: string[];
};

const EMPTY: RescheduleOutcome = { moved: [], moves: [], loops: [], errors: [] };

function clip(text: string) {
  return text.length > 500 ? `${text.slice(0, 499)}…` : text;
}

/**
 * Put every automatic task of the project where its links, durations,
 * constraints and calendar say, saving each move through the audited date
 * change: "Moved 2 working days later: 'Pour slab L2' now finishes Thu 10
 * Dec 2026 (after the dates of 'Pour slab L2' changed)". `cause` says what
 * triggered it; `reasons` replaces the engine's words for some tasks
 * (levelling Apply keeps levelling's explanation). Callers flush.
 */
export async function rescheduleProject(
  projectId: string,
  cause: string,
  opts: {
    session: SessionPayload;
    reasons?: Readonly<Record<string, string>>;
    /** Working days to keep for tasks whose calendar just changed. */
    durations?: Readonly<Record<string, number>>;
    /** Working minutes to keep for part-day tasks whose calendar just changed (1.25). */
    workMinutes?: Readonly<Record<string, number>>;
    /**
     * Move work left on tasks under way to the status date (1.51). Only
     * Update Project's "reschedule unfinished work" passes this; ordinary
     * edits never move work left, as in Project and P6.
     */
    resumeRemaining?: boolean;
  }
): Promise<RescheduleOutcome> {
  let tasks = listTasks(projectId);
  if (!tasks.some((t) => t.schedule_mode === "auto")) return EMPTY;
  await reloadSqlCollections(new Set(["schedule_calendars", "task_segments"]));
  tasks = listTasks(projectId);
  const result = autoSchedule(
    autoInputFor(projectId, tasks, {
      durations: opts.durations ?? null,
      workMinutes: opts.workMinutes ?? null,
      resumeRemaining: opts.resumeRemaining ?? false,
    })
  );
  if (!result.moves.length) return { ...EMPTY, loops: result.loops };
  const { session } = opts;
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const moved: Task[] = [];
  const errors: string[] = [];
  for (const m of result.moves) {
    const task = getTask(m.taskId) ?? byId.get(m.taskId);
    if (!task) continue;
    const own = opts.reasons?.[m.taskId]?.trim();
    const res = changeTaskDatesWithSegments({
      task,
      start_date: m.to.start,
      end_date: m.to.finish,
      // The engine places part-day tasks to the minute; whole days carry no times.
      start_time: m.to.start_time ?? null,
      end_time: m.to.end_time ?? null,
      reason: clip(`${own || m.reason} (after ${cause})`),
      source: "auto",
      actor: { id: session.sub, name: session.full_name },
      expectedVersion: task.version,
    });
    if (res.ok) {
      await auditDateChange(session, res);
      moved.push(res.task);
    } else if (res.error !== "unchanged") {
      errors.push(`${task.title}: ${res.error}`);
    }
  }
  return { moved, moves: result.moves, loops: result.loops, errors };
}

/** Sources that are a person setting dates (not the engine or a successor push). */
const HAND_SOURCES = new Set<TaskDateChangeSource>(["drawer", "table", "board", "gantt", "what-if", "usage"]);

/**
 * A start set by hand on an automatic task becomes "Start no earlier than"
 * that date, as in Project, so the task does not snap back; any levelling
 * delay is cleared (the start is now the person's). Audited. Returns the
 * constraint date, or null when nothing was held.
 */
export async function holdHandSetStart(
  session: SessionPayload,
  before: Task,
  after: Task,
  source: TaskDateChangeSource
): Promise<string | null> {
  if (!HAND_SOURCES.has(source)) return null;
  if (!after.start_date || after.start_date === before.start_date) return null;
  const tasks = listTasks(after.project_id);
  if (!isAutoLeaf(after, tasks)) return null;
  const prev = {
    constraint_type: after.constraint_type ?? null,
    constraint_date: after.constraint_date ?? null,
    leveling_delay: after.leveling_delay ?? null,
  };
  const next = {
    constraint_type: "SNET",
    constraint_date: after.start_date,
    leveling_delay: null,
  };
  const changed = (Object.keys(next) as (keyof typeof next)[]).filter((k) => prev[k] !== next[k]);
  if (!changed.length) return after.start_date;
  const res = updateTask(after.id, next);
  if (!res.ok) return null;
  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "task",
    entity_id: after.id,
    entity_label: after.title,
    project_id: after.project_id,
    before_data: prev,
    after_data: {
      ...next,
      reason: `Start set by hand on an automatic task: start no earlier than ${autoDayLabel(after.start_date)}`,
    },
    changed_fields: changed,
  });
  return after.start_date;
}

/** Working days of a task on a calendar (a calendar change keeps them, as in Project). */
export function taskWorkingDays(task: Task, calendarId: string | null | undefined): number | null {
  if (!task.start_date || !task.end_date) return null;
  const cal = taskWorkCalendar(task.project_id, calendarId);
  return Math.max(1, countWorkingDays(task.start_date.slice(0, 10), task.end_date.slice(0, 10), cal));
}

/**
 * Before a calendar's working days or hours change: the working days (and,
 * for part-day tasks, working minutes) of each automatic task that works on
 * it, so `rescheduleProject` keeps them as Project does (1.25).
 */
export function durationsOnCalendar(
  projectId: string,
  calendarId: string
): { durations: Record<string, number>; workMinutes: Record<string, number> } {
  const tasks = listTasks(projectId).filter((t) => !t.deleted_at);
  const durations: Record<string, number> = {};
  const workMinutes: Record<string, number> = {};
  for (const t of tasks) {
    if (!isAutoLeaf(t, tasks) || !t.start_date || !t.end_date) continue;
    if (taskCalendarRow(projectId, t.calendar_id)?.id !== calendarId) continue;
    if (hasTimes(t)) {
      const clock = workClock(t.start_date, taskWorkCalendar(projectId, t.calendar_id), taskHoursPerDay(projectId, t.calendar_id));
      const m = spanWorkMinutes(
        { start: t.start_date, finish: t.end_date, start_time: t.start_time, end_time: t.end_time },
        clock
      );
      if (m > 0) workMinutes[t.id] = m;
    } else {
      const d = taskWorkingDays(t, t.calendar_id);
      if (d != null) durations[t.id] = d;
    }
  }
  return { durations, workMinutes };
}

/** "the dates of 'Pour slab L2' changed" style causes. */
export function causeFor(what: string, task: Pick<Task, "title">) {
  return `${what} of '${task.title}' changed`;
}
