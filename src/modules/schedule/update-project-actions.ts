"use server";

/**
 * Status date and Update Project (1.35), as Microsoft Project's
 * Project › Status Date and Project › Update Project.
 *
 * The status date is the "as of" date for progress: earned value, the
 * report's schedule variance, where automatic scheduling resumes work left
 * and the Gantt's status date line. With none set, today is used, as
 * before.
 *
 * Update Project previews its changes, then saves them as one batch of
 * Gantt table edits (grid-actions.ts), so one Undo takes them all back.
 *
 * Since 1.51 this is the only place where work left on tasks under way
 * moves to the status date, as in Project and P6: setting the status date
 * or editing a task never does. The preview runs automatic scheduling on
 * the planned result, so it lists every task that will move (not only the
 * ones edited) and the project finish before and after; the undo covers
 * the work-left moves too.
 */
import { revalidatePath } from "next/cache";

import { formatIsoDate } from "@/lib/format";
import { logAudit } from "@/lib/audit/log";
import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import { requirePermission } from "@/lib/permissions/check";
import { autoSchedule, type AutoMove } from "@/lib/schedule/auto-schedule";
import {
  planUpdateProject,
  type UpdateChange,
  type UpdateCompleteRule,
  type UpdateMode,
  type UpdateSkip,
  type UpdateTaskInput,
} from "@/lib/schedule/update-project";
import { requireSession } from "@/modules/auth/actions";
import { getProject, setProjectStatusDate } from "@/modules/projects/store";
import { autoInputFor, rescheduleProject } from "@/modules/schedule/auto-reschedule";
import { applyGridEditsAction, type GridEditResult, type GridRawOp } from "@/modules/schedule/grid-actions";
import { listTaskSegments } from "@/modules/schedule/segments-store";
import { taskDayTest } from "@/modules/tasks/date-change-server";
import { listTasks, type Task } from "@/modules/tasks/store";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

async function canManage(projectId: string) {
  const session = await requireSession();
  const project = getProject(projectId);
  if (!project || project.org_id !== session.org_id) return { ok: false as const, error: "Project not found." };
  try {
    await requirePermission(session, "schedule.manage", { projectId });
  } catch {
    return { ok: false as const, error: "Only people who manage the schedule can do this." };
  }
  return { ok: true as const, session, project };
}

/** Set (or clear, with null) the project's status date. */
export async function setStatusDateAction(input: { projectId: string; date: string | null }) {
  const projectId = String(input.projectId ?? "");
  const date = input.date == null || input.date === "" ? null : String(input.date).slice(0, 10);
  if (date && !ISO_DAY.test(date)) return { ok: false as const, error: "Write the status date as 2027-02-05." };
  const gate = await canManage(projectId);
  if (!gate.ok) return gate;
  const { session, project } = gate;
  const before = project.status_date ?? null;
  if (before === date) return { ok: true as const, statusDate: date, rescheduled: 0 };
  setProjectStatusDate(project.id, date);
  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "project",
    entity_id: project.id,
    entity_label: [project.code, project.name].filter(Boolean).join(" · "),
    project_id: project.id,
    before_data: { status_date: before },
    after_data: { status_date: date },
    changed_fields: ["status_date"],
  });
  // Setting the status date moves nothing (1.51), as in Project and P6:
  // work left moves only through Update Project's "reschedule".
  await flushPersistence(null);
  revalidatePath(`/projects/${project.id}/schedule`);
  return { ok: true as const, statusDate: date, rescheduled: 0 };
}

export type UpdateProjectPreview = {
  ok: true;
  statusDate: string;
  changes: UpdateChange[];
  skipped: UpdateSkip[];
  /** Project finish (latest task finish) now and after the update. */
  finish: { before: string | null; after: string | null };
};

export type UpdateProjectResult =
  | UpdateProjectPreview
  | { ok: true; applied: true; statusDate: string; result: GridEditResult; label: string }
  | { ok: false; error: string };

function inputsOf(projectId: string): { inputs: UpdateTaskInput[]; byId: Map<string, Task> } {
  const tasks = listTasks(projectId).filter((t) => !t.deleted_at);
  const parents = new Set(tasks.map((t) => t.parent_id).filter((p): p is string => Boolean(p)));
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const inputs = tasks.map(
    (t): UpdateTaskInput => ({
      id: t.id,
      title: t.title,
      start: t.start_date ?? null,
      finish: t.end_date ?? null,
      progress: Number(t.progress ?? 0),
      status: t.status,
      actualStart: t.actual_start ?? null,
      actualFinish: t.actual_finish ?? null,
      auto: t.schedule_mode === "auto",
      summary: parents.has(t.id),
      milestone: Boolean(t.milestone),
      locked: Boolean(t.date_locked),
      segments: listTaskSegments(t.id),
      constraintType: t.constraint_type ?? null,
      constraintDate: t.constraint_date ?? null,
    })
  );
  return { inputs, byId };
}

/** The edits that carry out a plan, in the Gantt table's exact form. */
function opsFor(changes: UpdateChange[], byId: Map<string, Task>): GridRawOp[] {
  const ops: GridRawOp[] = [];
  for (const c of changes) {
    const t = byId.get(c.taskId);
    if (!t) continue;
    if (c.progress) {
      ops.push({
        op: "set-progress",
        taskId: t.id,
        progress: c.progress.to,
        status: c.status ?? t.status,
        actualStart: c.actualStart ?? t.actual_start ?? null,
        actualFinish: c.actualFinish ?? t.actual_finish ?? null,
      });
    }
    if (c.dates) {
      ops.push({
        op: "set-dates",
        taskId: t.id,
        start: c.dates.start,
        finish: c.dates.finish,
        startTime: t.start_time ?? null,
        endTime: t.end_time ?? null,
        milestone: Boolean(t.milestone),
        segments: c.dates.segments,
      });
    }
    if (c.constraint) {
      ops.push({ op: "set-constraint", taskId: t.id, type: c.constraint.type, date: c.constraint.date });
    }
  }
  return ops;
}

/**
 * Preview (apply false) or carry out Update Project. Applying also makes
 * the date given the project's status date.
 */
export async function updateProjectAction(input: {
  projectId: string;
  statusDate: string;
  mode: UpdateMode;
  complete?: UpdateCompleteRule;
  apply?: boolean;
}): Promise<UpdateProjectResult> {
  const projectId = String(input.projectId ?? "");
  const statusDate = String(input.statusDate ?? "").slice(0, 10);
  if (!ISO_DAY.test(statusDate)) return { ok: false, error: "Pick a status date." };
  const mode: UpdateMode = input.mode === "reschedule" ? "reschedule" : "complete";
  const complete: UpdateCompleteRule = input.complete === "binary" ? "binary" : "proportional";
  const gate = await canManage(projectId);
  if (!gate.ok) return gate;
  await reloadSqlCollections(new Set(["tasks", "task_dependencies", "task_segments"]), { force: true });
  const { inputs, byId } = inputsOf(projectId);
  const plan = planUpdateProject(inputs, (t) => taskDayTest(byId.get(t.id)!), { statusDate, mode, complete });
  const resumeRemaining = mode === "reschedule";
  if (!input.apply) {
    const sim = simulate(projectId, [...byId.values()], plan.changes, statusDate, resumeRemaining);
    return { ok: true, statusDate, changes: [...plan.changes, ...sim.follows], skipped: plan.skipped, finish: sim.finish };
  }

  // The status date first: the work-left pass below resumes work from it.
  const set = await setStatusDateAction({ projectId, date: statusDate });
  if (!set.ok) return { ok: false, error: set.error };
  const { session } = gate;
  const label = `Update Project as at ${formatIsoDate(statusDate)}`;
  const ops = opsFor(plan.changes, byId);
  let result: GridEditResult = ops.length
    ? await applyGridEditsAction({ projectId, ops, reason: label })
    : { ok: true, applied: 0, created: {}, undo: [], tasks: [], rescheduled: 0, message: "Nothing to update." };

  if (resumeRemaining && (result.ok || (result.applied ?? 0) > 0)) {
    // Work left on automatic tasks under way resumes after the status date.
    await reloadSqlCollections(new Set(["tasks", "task_dependencies", "task_segments"]), { force: true });
    const before = new Map(listTasks(projectId).map((t) => [t.id, t]));
    const segs = new Map<string, ReturnType<typeof listTaskSegments>>();
    for (const t of before.values()) {
      if (t.schedule_mode === "auto" && !t.deleted_at) segs.set(t.id, listTaskSegments(t.id));
    }
    const auto = await rescheduleProject(projectId, label, { session, resumeRemaining: true });
    await flushPersistence(null);
    const undoMoves = undoForMoves(auto.moves, before, segs);
    if (result.ok) {
      const moved = result.rescheduled + auto.moved.length;
      result = {
        ...result,
        // The work-left moves came last, so they are undone first.
        undo: [...undoMoves, ...result.undo],
        rescheduled: moved,
        message:
          result.applied || auto.moved.length
            ? `Saved ${result.applied} change${result.applied === 1 ? "" : "s"}${
                moved ? ` · ${moved} automatic task${moved === 1 ? "" : "s"} moved` : ""
              }`
            : "Nothing to update.",
      };
    } else {
      result = { ...result, undo: [...undoMoves, ...(result.undo ?? [])] };
    }
  }
  revalidatePath(`/projects/${projectId}/schedule`);
  return { ok: true, applied: true, statusDate, label, result };
}

/**
 * Undo for the work-left pass: put back the finish of each task under way it
 * moved (its start stays). Tasks that only followed their links go back on
 * their own when the undo's scheduling pass runs.
 */
function undoForMoves(
  moves: readonly AutoMove[],
  before: ReadonlyMap<string, Task>,
  segs: ReadonlyMap<string, ReturnType<typeof listTaskSegments>>
): GridRawOp[] {
  const ops: GridRawOp[] = [];
  for (const m of moves) {
    const t = before.get(m.taskId);
    if (!t || m.driver.kind !== "remaining") continue;
    ops.push({
      op: "set-dates",
      taskId: t.id,
      start: t.start_date ?? null,
      finish: t.end_date ?? null,
      startTime: t.start_time ?? null,
      endTime: t.end_time ?? null,
      milestone: Boolean(t.milestone),
      segments: segs.get(t.id) ?? [],
    });
  }
  return ops;
}

const fmtDay = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

/** Latest finish of the tasks that are not summaries. */
function latestFinish(tasks: readonly Task[]): string | null {
  const parents = new Set(tasks.map((t) => t.parent_id).filter(Boolean));
  let out: string | null = null;
  for (const t of tasks) {
    if (parents.has(t.id) || !t.end_date) continue;
    const d = t.end_date.slice(0, 10);
    if (!out || d > out) out = d;
  }
  return out;
}

/**
 * What automatic scheduling does after the plan's edits: the tasks it moves
 * that the plan does not edit, and the project finish before and after.
 * Pure over an in-memory copy; nothing is saved.
 */
function simulate(
  projectId: string,
  tasks: readonly Task[],
  changes: readonly UpdateChange[],
  statusDate: string,
  resumeRemaining: boolean
): { follows: UpdateChange[]; finish: UpdateProjectPreview["finish"] } {
  const byChange = new Map(changes.map((c) => [c.taskId, c]));
  const sim = tasks.map((t): Task => {
    const c = byChange.get(t.id);
    if (!c) return t;
    const next: Task = { ...t };
    if (c.progress) {
      next.progress = c.progress.to;
      if (c.status) next.status = c.status;
      if (c.actualStart) next.actual_start = c.actualStart;
      if (c.actualFinish) next.actual_finish = c.actualFinish;
    }
    if (c.dates) {
      next.start_date = c.dates.start;
      next.end_date = c.dates.finish;
    }
    if (c.constraint) {
      next.constraint_type = c.constraint.type;
      next.constraint_date = c.constraint.date;
      next.leveling_delay = null;
    }
    return next;
  });
  const before = latestFinish(tasks);
  if (!sim.some((t) => t.schedule_mode === "auto")) {
    return { follows: [], finish: { before, after: latestFinish(sim) } };
  }
  const input = autoInputFor(projectId, sim, { resumeRemaining });
  if (resumeRemaining) input.statusDate = statusDate;
  const res = autoSchedule(input);
  const moved = new Map(res.moves.map((m) => [m.taskId, m]));
  const after = latestFinish(
    sim.map((t) => {
      const m = moved.get(t.id);
      return m ? { ...t, start_date: m.to.start, end_date: m.to.finish } : t;
    })
  );
  const follows: UpdateChange[] = [];
  for (const m of res.moves) {
    if (!m.to.start || !m.to.finish) continue;
    const planned = byChange.get(m.taskId);
    const where = `${fmtDay(m.to.start)} – ${fmtDay(m.to.finish)}`;
    if (planned) {
      // Edited by the plan and placed by scheduling: say where it lands.
      planned.what = `${planned.what}; lands ${where}`;
      continue;
    }
    follows.push({
      taskId: m.taskId,
      title: m.title,
      what:
        m.driver.kind === "remaining"
          ? `Work left resumes after the status date; finishes ${fmtDay(m.to.finish)}`
          : `Follows its links: ${where}`,
      follows: { start: m.to.start, finish: m.to.finish },
    });
  }
  return { follows, finish: { before, after } };
}
