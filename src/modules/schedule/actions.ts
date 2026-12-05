"use server";

import { logAudit } from "@/lib/audit/log";
import {
  addDaysIso,
  computeCpm,
  cpmDurationDays,
  cpmLinks,
  dayDelta,
  durationDays,
} from "@/lib/schedule/cpm";
import { resourceOverallocation } from "@/lib/schedule/overallocation";
import { reloadSqlCollections } from "@/lib/persistence/sync";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { createBaseline, listBaselines } from "@/modules/schedule/baselines";
import {
  listAssignments,
  listResources,
  memoTaskWorkCalendar,
  overallocCalendars,
  projectWorkCalendar,
} from "@/modules/schedule/import/store";
import { changeTaskDatesAction } from "@/modules/tasks/actions";
import { getTask, listTasks } from "@/modules/tasks/store";

export async function getGanttAction(projectId: string) {
  const session = await requireSession();
  await requirePermission(session, "schedule.view", { projectId });
  await reloadSqlCollections(
    new Set(["tasks", "task_dependencies", "task_checklist_items"]),
    { force: true }
  );
  const tasks = listTasks(projectId);
  const origin = tasks
    .map((t) => t.start_date)
    .filter((d): d is string => Boolean(d))
    .sort()[0];
  const calFor = memoTaskWorkCalendar(projectId);
  const cpm = computeCpm(
    tasks.map((t) => ({
      id: t.id,
      duration_days: cpmDurationDays(
        t.start_date,
        t.end_date,
        calFor(t.calendar_id)
      ),
      links: cpmLinks(t.dependencies),
      constraint: {
        type: t.constraint_type,
        offset:
          origin && t.constraint_date
            ? dayDelta(origin, t.constraint_date)
            : null,
      },
    }))
  );
  const overallocation = resourceOverallocation({
    tasks,
    resources: listResources(projectId),
    assignments: listAssignments(projectId),
    calendars: overallocCalendars(),
  });
  return {
    tasks,
    cpm,
    baselines: listBaselines(projectId),
    workCalendar: projectWorkCalendar(projectId),
    overallocation,
  };
}

/** Gantt drag: shift start, keep duration. Same audited path as other date edits. */
export async function rescheduleTaskAction(input: {
  taskId: string;
  start_date: string;
  version: number;
  reason: string;
}) {
  const task = getTask(input.taskId);
  if (!task)
    return {
      ok: false as const,
      error: "not_found",
      message: "Task not found.",
    };
  const dur = durationDays(task.start_date, task.end_date);
  const end = addDaysIso(input.start_date, dur);
  return changeTaskDatesAction({
    taskId: input.taskId,
    version: input.version,
    start_date: input.start_date,
    end_date: end,
    reason: input.reason,
    source: "gantt",
  });
}

/** Gantt edge drag: change only the start or only the finish. */
export async function resizeTaskDatesAction(input: {
  taskId: string;
  start_date: string;
  end_date: string;
  version: number;
  reason: string;
}) {
  if (input.end_date < input.start_date) {
    return {
      ok: false as const,
      error: "invalid",
      message: "Finish cannot be before start.",
    };
  }
  return changeTaskDatesAction({
    taskId: input.taskId,
    version: input.version,
    start_date: input.start_date,
    end_date: input.end_date,
    reason: input.reason,
    source: "gantt",
  });
}

export async function saveBaselineAction(projectId: string, name: string) {
  const session = await requireSession();
  await requirePermission(session, "schedule.manage", { projectId });
  const tasks = listTasks(projectId);
  const baseline = createBaseline(projectId, name || "Baseline", tasks);
  await logAudit({
    session,
    org_id: session.org_id,
    action: "baseline_created",
    entity_type: "project",
    entity_id: projectId,
    entity_label: baseline.name,
    project_id: projectId,
  });
  return { ok: true as const, baseline };
}
