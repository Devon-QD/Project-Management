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
 */
import { revalidatePath } from "next/cache";

import { logAudit } from "@/lib/audit/log";
import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import { requirePermission } from "@/lib/permissions/check";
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
import { rescheduleProject } from "@/modules/schedule/auto-reschedule";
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
  // Work left on automatic tasks under way resumes after the status date.
  await reloadSqlCollections(new Set(["tasks", "task_dependencies", "task_segments"]), { force: true });
  const auto = await rescheduleProject(project.id, "the status date", { session });
  await flushPersistence(null);
  revalidatePath(`/projects/${project.id}/schedule`);
  return { ok: true as const, statusDate: date, rescheduled: auto.moved.length };
}

export type UpdateProjectPreview = {
  ok: true;
  statusDate: string;
  changes: UpdateChange[];
  skipped: UpdateSkip[];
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
  if (!input.apply) return { ok: true, statusDate, changes: plan.changes, skipped: plan.skipped };

  // The status date first: rescheduling after the edits resumes work from it.
  const set = await setStatusDateAction({ projectId, date: statusDate });
  if (!set.ok) return { ok: false, error: set.error };
  const label = `Update Project as at ${statusDate}`;
  const ops = opsFor(plan.changes, byId);
  if (!ops.length) {
    return {
      ok: true,
      applied: true,
      statusDate,
      label,
      result: { ok: true, applied: 0, created: {}, undo: [], tasks: [], rescheduled: set.rescheduled, message: "Nothing to update." },
    };
  }
  const result = await applyGridEditsAction({ projectId, ops, reason: label });
  revalidatePath(`/projects/${projectId}/schedule`);
  return { ok: true, applied: true, statusDate, label, result };
}
