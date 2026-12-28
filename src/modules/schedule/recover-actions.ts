"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { cpmDayLinks } from "@/lib/schedule/cpm";
import { tzDateIso } from "@/lib/schedule/progress";
import {
  planRecovery,
  RECOVER_MAX_DAYS,
  type RecoverResult,
  type RecoverTask,
} from "@/lib/schedule/recover-finish";
import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import { hasPermission, requirePermission } from "@/lib/permissions/check";
import { canWriteProject } from "@/lib/permissions/project-acl";
import { requireSession } from "@/modules/auth/actions";
import { getProject } from "@/modules/projects/store";
import {
  getCalendar,
  listAssignments,
  listProjectResourceRates,
  listResources,
  memoTaskWorkCalendar,
  overallocCalendars,
  taskCalendarRow,
  withTypedDays,
} from "@/modules/schedule/import/store";
import {
  discardScenario,
  ensureDraftScenario,
  getDraftScenario,
  overlayForScenario,
  setScenarioDate,
  setScenarioOvertime,
} from "@/modules/schedule/scenario-store";
import { segmentsByTask } from "@/modules/schedule/segments-store";
import { listTasks, type Task } from "@/modules/tasks/store";

/** The draft scenario's name while it holds a Recover the finish plan. */
const RECOVER_SCENARIO_NAME = "Recover the finish";

const recoverSchema = z.object({
  projectId: z.string().min(1),
  days: z
    .number()
    .int("Give a whole number of working days.")
    .min(1, "Ask for at least one working day.")
    .max(RECOVER_MAX_DAYS, `Ask for ${RECOVER_MAX_DAYS} working days at most.`),
  maxOvertimePerDay: z.number().min(0).max(12, "No more than 12 hours of overtime a day.").nullish(),
});

export type RecoverFinishResponse =
  | {
      ok: true;
      result: RecoverResult;
      /** The draft holding the plan; null when nothing changes or the user can't apply. */
      scenarioId: string | null;
      /** schedule.manage: may Apply / Discard. */
      canApply: boolean;
      /** Tasks an earlier what-if overlay had moved, now replaced. */
      replaced: number;
    }
  | { ok: false; error: string };

function dayOf(value: string | Date | null | undefined): string | null {
  if (value == null) return null;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString().slice(0, 10) : null;
  const s = String(value);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

function recoverTask(
  t: Task,
  calFor: ReturnType<typeof memoTaskWorkCalendar>,
  pieces: ReturnType<typeof segmentsByTask>
): RecoverTask {
  return {
    id: t.id,
    title: t.title,
    start: dayOf(t.start_date),
    finish: dayOf(t.end_date),
    parent_id: t.parent_id,
    calendar: calFor(t.calendar_id),
    ownCalendar: Boolean(t.calendar_id && getCalendar(t.calendar_id)),
    hoursPerDay: taskCalendarRow(t.project_id, t.calendar_id)?.hours_per_day ?? null,
    // Recover the finish moves whole working days: an hour lag counts as its whole days.
    links: cpmDayLinks(t.dependencies),
    constraint_type: t.constraint_type ?? null,
    constraint_date: dayOf(t.constraint_date),
    status: t.status,
    progress: t.progress,
    actual_start: dayOf(t.actual_start),
    actual_finish: dayOf(t.actual_finish),
    schedule_mode: t.schedule_mode ?? null,
    inactive: t.inactive ?? null,
    milestone: t.milestone ?? null,
    date_locked: t.date_locked ?? null,
    quantityDriven: Boolean((t.qty_planned ?? 0) > 0 && (t.production_rate ?? 0) > 0),
    segments: pieces.get(t.id) ?? null,
    start_time: t.start_time ?? null,
    end_time: t.end_time ?? null,
  };
}

/**
 * Recover the finish: plan overtime on the critical path to bring the
 * finish back by `days` working days (lib/schedule/recover-finish.ts) and
 * put the plan in the what-if draft (stored dates and hours unchanged).
 * Apply = `promoteWhatIfAction` (audited date change and overtime per
 * task); Discard = `discardWhatIfAction`.
 */
export async function recoverFinishAction(input: {
  projectId: string;
  days: number;
  maxOvertimePerDay?: number | null;
}): Promise<RecoverFinishResponse> {
  const session = await requireSession();
  const parsed = recoverSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the number of days." };
  }
  const { projectId, days, maxOvertimePerDay } = parsed.data;
  const project = getProject(projectId);
  if (!project || project.org_id !== session.org_id) return { ok: false, error: "Project not found." };
  await requirePermission(session, "schedule.edit", {
    projectId,
    entityType: "project",
    entityId: projectId,
  });
  if (!canWriteProject(session, projectId)) {
    return { ok: false, error: "You can view this project but not change its schedule." };
  }
  await reloadSqlCollections(new Set(["tasks", "task_dependencies"]), { force: true });
  await reloadSqlCollections(
    new Set([
      "schedule_calendars",
      "schedule_resources",
      "schedule_resource_rates",
      "schedule_assignments",
      "schedule_assignment_days",
      "schedule_scenarios",
      "schedule_scenario_dates",
      "schedule_scenario_overtime",
      "task_segments",
    ])
  );

  const calFor = memoTaskWorkCalendar(projectId);
  const pieces = segmentsByTask([projectId]);
  const calendars = overallocCalendars();
  const result = planRecovery({
    tasks: listTasks(projectId).map((t) => recoverTask(t, calFor, pieces)),
    resources: listResources(projectId).map((r) => ({
      id: r.id,
      name: r.name,
      type: r.type,
      standard_rate: r.standard_rate ?? null,
      max_overtime_week: r.max_overtime_week ?? null,
      calendar: r.calendar_id ? calendars.byId(r.calendar_id) : null,
    })),
    assignments: withTypedDays(listAssignments(projectId), [projectId]),
    rates: listProjectResourceRates(projectId),
    options: { days, statusDate: tzDateIso(), maxOvertimePerDay: maxOvertimePerDay ?? null },
  });

  // The plan goes in the what-if draft, for people who can also apply or discard it.
  const canApply = hasPermission(session, "schedule.manage", { projectId });
  let scenarioId: string | null = null;
  let replaced = 0;
  if (canApply && result.moves.length) {
    const existing = getDraftScenario({ org_id: session.org_id, project_id: projectId });
    if (existing) {
      replaced = overlayForScenario(existing.id).filter((o) => o.wouldMove).length;
      discardScenario(existing.id);
    }
    const scenario = ensureDraftScenario({
      org_id: session.org_id,
      project_id: projectId,
      created_by: session.sub,
      name: RECOVER_SCENARIO_NAME,
    });
    for (const m of result.moves) {
      setScenarioDate({ scenario_id: scenario.id, task_id: m.taskId, start_date: m.to.start, end_date: m.to.finish });
    }
    for (const c of result.changes) {
      for (const o of c.overtime) {
        setScenarioOvertime({
          scenario_id: scenario.id,
          project_id: projectId,
          task_id: c.taskId,
          assignment_id: o.assignmentId,
          overtime_hours: o.after,
          work_hours: o.workHours,
        });
      }
    }
    scenarioId = scenario.id;
    await flushPersistence(null);
    revalidatePath(`/projects/${projectId}/schedule`);
  }
  return { ok: true, result, scenarioId, canApply, replaced };
}
