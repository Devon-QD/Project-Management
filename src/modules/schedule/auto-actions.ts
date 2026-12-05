"use server";

/**
 * Automatic scheduling actions (1.23): the Switch to automatic preview,
 * Respect links on a manual task, and the project's "new tasks are"
 * setting. Rescheduling itself runs inside the actions that change an
 * input (modules/schedule/auto-reschedule.ts).
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import { hasPermission, requirePermission } from "@/lib/permissions/check";
import { canWriteProject } from "@/lib/permissions/project-acl";
import { taskEditScopeNeeded } from "@/lib/permissions/scope";
import {
  autoSchedule,
  type AutoLoop,
  type AutoMove,
  type LinkFix,
} from "@/lib/schedule/auto-schedule";
import { requireSession } from "@/modules/auth/actions";
import { getProject, setDefaultScheduleMode, setPartDayScheduling } from "@/modules/projects/store";
import {
  autoInputFor,
  hasPredecessors,
  projectLinkWarnings,
  rescheduleProject,
  summaryIds,
} from "@/modules/schedule/auto-reschedule";
import {
  discardScenario,
  ensureDraftScenario,
  getDraftScenario,
  overlayForScenario,
  setScenarioDate,
} from "@/modules/schedule/scenario-store";
import {
  SWITCH_AUTO_KEEP_SCENARIO_NAME,
  SWITCH_AUTO_SCENARIO_NAME,
} from "@/modules/schedule/scenario-names";
import {
  auditDateChange,
  changeTaskDatesWithSegments,
} from "@/modules/tasks/date-change-server";
import { getTask, listTasks, type Task } from "@/modules/tasks/store";

type TaskRef = { id: string; title: string };

export type SwitchPreviewResponse =
  | {
      ok: true;
      /** Tasks that would become automatic. */
      switching: TaskRef[];
      /** Every date that would move, with why. */
      moves: AutoMove[];
      finish: { before: string | null; after: string | null; days: number };
      loops: AutoLoop[];
      /** Tied to a contract date: left manual unless included. */
      contract: TaskRef[];
      /** Recurring occurrences stay manual. */
      recurring: TaskRef[];
      /** No start date: left as they are. */
      skipped: { taskId: string; title: string; why: string }[];
      /** Nothing before them: kept at their start ("Start no earlier than"). */
      anchored: TaskRef[];
      scenarioId: string | null;
      canApply: boolean;
      /** Tasks an earlier what-if overlay had moved, now replaced. */
      replaced: number;
    }
  | { ok: false; error: string };

const previewSchema = z.object({
  projectId: z.string().min(1),
  /** null = every task in the project. */
  taskIds: z.array(z.string().min(1)).max(5000).nullable(),
  includeContract: z.boolean().default(false),
  keepStarts: z.boolean().default(true),
});

const ref = (t: Task): TaskRef => ({ id: t.id, title: t.title });

/**
 * Switch to automatic, previewed: runs the engine as if the chosen tasks
 * were automatic and puts every date that would move in the what-if draft
 * (stored dates unchanged). Apply = `promoteWhatIfAction` (switches them and
 * reschedules, audited); Discard = `discardWhatIfAction`.
 */
export async function previewSwitchToAutomaticAction(input: {
  projectId: string;
  taskIds: string[] | null;
  includeContract?: boolean;
  keepStarts?: boolean;
}): Promise<SwitchPreviewResponse> {
  const session = await requireSession();
  const parsed = previewSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Choose the tasks to switch." };
  const { projectId, includeContract, keepStarts } = parsed.data;
  const project = getProject(projectId);
  if (!project || project.org_id !== session.org_id) return { ok: false, error: "Project not found." };
  await requirePermission(session, "schedule.edit", { projectId, entityType: "project", entityId: projectId });
  if (!canWriteProject(session, projectId)) {
    return { ok: false, error: "You can view this project but not change its schedule." };
  }
  await reloadSqlCollections(new Set(["tasks", "task_dependencies", "task_segments"]), { force: true });
  await reloadSqlCollections(new Set(["schedule_calendars", "schedule_scenarios", "schedule_scenario_dates"]));

  const tasks = listTasks(projectId);
  const summaries = summaryIds(tasks);
  const wanted = parsed.data.taskIds ? new Set(parsed.data.taskIds) : null;
  const contract: TaskRef[] = [];
  const recurring: TaskRef[] = [];
  const switching: Task[] = [];
  for (const t of tasks) {
    if (wanted && !wanted.has(t.id)) continue;
    if (t.schedule_mode === "auto") continue;
    // A summary with no mode already rolls up: only an explicit manual one switches.
    if (summaries.has(t.id) && t.schedule_mode !== "manual") continue;
    if (t.recurrence_id && t.occurrence_index != null) {
      recurring.push(ref(t));
      continue;
    }
    if ((t.contract_deadline_id || t.is_time_bar) && !includeContract) {
      contract.push(ref(t));
      continue;
    }
    switching.push(t);
  }
  const switchIds = new Set(switching.map((t) => t.id));
  const anchored = keepStarts
    ? switching.filter(
        (t) =>
          !summaries.has(t.id) &&
          t.start_date &&
          !hasPredecessors(t, tasks) &&
          (t.constraint_type ?? "ASAP").toUpperCase() === "ASAP"
      )
    : [];
  const result = autoSchedule(
    autoInputFor(projectId, tasks, {
      asAuto: switchIds,
      holds: anchored.length
        ? { starts: Object.fromEntries(anchored.map((t) => [t.id, t.start_date!.slice(0, 10)])), as: "snet" }
        : null,
    })
  );

  const canApply = hasPermission(session, "schedule.manage", { projectId });
  let scenarioId: string | null = null;
  let replaced = 0;
  if (canApply && (switching.length || result.moves.length)) {
    const existing = getDraftScenario({ org_id: session.org_id, project_id: projectId });
    if (existing) {
      replaced = overlayForScenario(existing.id).filter((o) => o.wouldMove).length;
      discardScenario(existing.id);
    }
    const scenario = ensureDraftScenario({
      org_id: session.org_id,
      project_id: projectId,
      created_by: session.sub,
      name: keepStarts ? SWITCH_AUTO_KEEP_SCENARIO_NAME : SWITCH_AUTO_SCENARIO_NAME,
    });
    // Every task that switches has a row (Apply switches the draft's tasks),
    // at the dates it would take; tasks already automatic only when they move.
    const at = new Map(result.moves.map((m) => [m.taskId, m.to]));
    for (const t of switching) {
      if (!t.start_date) continue;
      const to = at.get(t.id);
      setScenarioDate({
        scenario_id: scenario.id,
        task_id: t.id,
        start_date: to?.start ?? t.start_date,
        end_date: to?.finish ?? t.end_date,
      });
    }
    for (const m of result.moves) {
      if (switchIds.has(m.taskId)) continue;
      setScenarioDate({ scenario_id: scenario.id, task_id: m.taskId, start_date: m.to.start, end_date: m.to.finish });
    }
    scenarioId = scenario.id;
    await flushPersistence(null);
    revalidatePath(`/projects/${projectId}/schedule`);
  }
  return {
    ok: true,
    switching: switching.map(ref),
    moves: result.moves,
    finish: result.finish,
    loops: result.loops,
    contract,
    recurring,
    skipped: result.skipped.filter((s) => switchIds.has(s.taskId)),
    anchored: anchored.map(ref),
    scenarioId,
    canApply,
    replaced,
  };
}

/**
 * Respect links: move a manual task to the earliest dates its links allow
 * (keeping its working days), through the audited date change.
 */
export async function respectLinksAction(input: {
  taskId: string;
  version: number;
  source?: "drawer" | "gantt";
}) {
  const session = await requireSession();
  await reloadSqlCollections(
    new Set(["tasks", "task_dependencies", "task_date_changes", "task_segments", "project_members"]),
    { force: true }
  );
  await reloadSqlCollections(new Set(["schedule_calendars"]));
  const task = getTask(input.taskId);
  if (!task) return { ok: false as const, error: "not_found", message: "Task not found." };
  await requirePermission(session, "tasks.edit", {
    scopeNeeded: taskEditScopeNeeded(session, task),
    projectId: task.project_id,
    entityType: "task",
    entityId: task.id,
  });
  const fix = projectLinkWarnings(task.project_id, listTasks(task.project_id))[task.id];
  if (!fix || !fix.fixable) {
    return { ok: false as const, error: "unchanged", message: "Its links are already respected." };
  }
  const res = changeTaskDatesWithSegments({
    task,
    start_date: fix.start,
    end_date: fix.finish,
    reason: `Respect links: ${fix.warnings.map((w) => w.text).join("; ")}`.slice(0, 500),
    source: input.source === "gantt" ? "gantt" : "drawer",
    actor: { id: session.sub, name: session.full_name },
    expectedVersion: input.version,
  });
  if (!res.ok) {
    return {
      ok: false as const,
      error: res.error,
      message: res.error === "conflict" ? "Someone else changed this task. Reload and try again." : `Could not move it (${res.error}).`,
      task: res.task,
    };
  }
  await auditDateChange(session, res);
  const auto = await rescheduleProject(task.project_id, `'${task.title}' was moved to respect its links`, { session });
  await flushPersistence(null);
  return { ok: true as const, task: getTask(task.id) ?? res.task, rescheduled: auto.moved };
}

/**
 * Broken links on manual tasks (and summaries' late children), for the
 * Gantt's warning marks after a local edit; the project's "new tasks are".
 */
export async function scheduleModeStateAction(projectId: string): Promise<{
  linkWarnings: Record<string, LinkFix>;
  defaultScheduleMode: "manual" | "auto";
}> {
  const session = await requireSession();
  await requirePermission(session, "schedule.view", { projectId });
  const project = getProject(projectId);
  if (!project || project.org_id !== session.org_id) return { linkWarnings: {}, defaultScheduleMode: "manual" };
  await reloadSqlCollections(new Set(["tasks", "task_dependencies", "schedule_calendars"]));
  return {
    linkWarnings: projectLinkWarnings(projectId, listTasks(projectId)),
    defaultScheduleMode: project.default_schedule_mode === "auto" ? "auto" : "manual",
  };
}

/** The project's "new tasks are" setting: Manual (default) or Automatic. */
/**
 * Project setting Part-day scheduling (1.25): tasks may carry start and
 * finish times and durations in hours ("4h"). Off by default; an import
 * with times turns it on. Turning it off keeps times already set.
 */
export async function setPartDaySchedulingAction(input: { projectId: string; enabled: boolean }) {
  const session = await requireSession();
  const enabled = input.enabled === true;
  try {
    await requirePermission(session, "schedule.manage", { projectId: input.projectId });
  } catch {
    return { ok: false as const, error: "Only people who manage the schedule can change this." };
  }
  const project = getProject(input.projectId);
  if (!project || project.org_id !== session.org_id) return { ok: false as const, error: "Project not found." };
  const before = project.part_day_scheduling === true;
  if (before === enabled) return { ok: true as const, enabled };
  setPartDayScheduling(project.id, enabled);
  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "project",
    entity_id: project.id,
    entity_label: [project.code, project.name].filter(Boolean).join(" · "),
    project_id: project.id,
    before_data: { part_day_scheduling: before },
    after_data: { part_day_scheduling: enabled },
    changed_fields: ["part_day_scheduling"],
  });
  await flushPersistence(null);
  revalidatePath(`/projects/${project.id}/schedule`);
  revalidatePath(`/projects/${project.id}/settings`);
  return { ok: true as const, enabled };
}

export async function setDefaultScheduleModeAction(input: { projectId: string; mode: "manual" | "auto" }) {
  const session = await requireSession();
  const mode: "manual" | "auto" = input.mode === "auto" ? "auto" : "manual";
  try {
    await requirePermission(session, "schedule.manage", { projectId: input.projectId });
  } catch {
    return { ok: false as const, error: "Only people who manage the schedule can change this." };
  }
  const project = getProject(input.projectId);
  if (!project || project.org_id !== session.org_id) return { ok: false as const, error: "Project not found." };
  const before = project.default_schedule_mode ?? "manual";
  if (before === mode) return { ok: true as const, mode };
  setDefaultScheduleMode(project.id, mode);
  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "project",
    entity_id: project.id,
    entity_label: [project.code, project.name].filter(Boolean).join(" · "),
    project_id: project.id,
    before_data: { default_schedule_mode: before },
    after_data: { default_schedule_mode: mode },
    changed_fields: ["default_schedule_mode"],
  });
  await flushPersistence(null);
  revalidatePath(`/projects/${project.id}/schedule`);
  revalidatePath(`/projects/${project.id}/settings`);
  return { ok: true as const, mode };
}
