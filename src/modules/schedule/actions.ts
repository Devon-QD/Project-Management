"use server";

import { logAudit } from "@/lib/audit/log";
import {
  addDaysIso,
  computeCpm,
  durationDays,
} from "@/lib/schedule/cpm";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { createBaseline, listBaselines } from "@/modules/schedule/baselines";
import { getTask, listTasks, updateTask } from "@/modules/tasks/store";

export async function getGanttAction(projectId: string) {
  const session = await requireSession();
  await requirePermission(session, "schedule.view");
  const tasks = listTasks(projectId);
  const cpm = computeCpm(
    tasks.map((t) => ({
      id: t.id,
      duration_days: durationDays(t.start_date, t.end_date),
      depends_on: t.depends_on,
    }))
  );
  return {
    tasks,
    cpm,
    baselines: listBaselines(projectId),
  };
}

export async function rescheduleTaskAction(input: {
  taskId: string;
  start_date: string;
  version: number;
}) {
  const session = await requireSession();
  await requirePermission(session, "schedule.edit");
  const task = getTask(input.taskId);
  if (!task) return { ok: false as const, error: "not_found" };
  const dur = durationDays(task.start_date, task.end_date);
  const end = addDaysIso(input.start_date, dur);
  const result = updateTask(
    input.taskId,
    { start_date: input.start_date, end_date: end },
    input.version
  );
  if (!result.ok) {
    return {
      ok: false as const,
      error: result.error,
      task: result.task,
    };
  }
  await logAudit({
    session,
    org_id: session.org_id,
    action: "reschedule",
    entity_type: "task",
    entity_id: task.id,
    entity_label: task.title,
    project_id: task.project_id,
    before_data: { start: task.start_date, end: task.end_date },
    after_data: { start: result.task.start_date, end: result.task.end_date },
  });
  return { ok: true as const, task: result.task };
}

export async function saveBaselineAction(projectId: string, name: string) {
  const session = await requireSession();
  await requirePermission(session, "schedule.manage");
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
