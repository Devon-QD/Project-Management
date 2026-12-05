"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import {
  discardScenario,
  ensureDraftScenario,
  getDraftScenario,
  overlayForScenario,
  scenarioView,
  setScenarioDate,
} from "@/modules/schedule/scenario-store";
import { setTaskSegments } from "@/modules/schedule/segments-store";
import { changeTaskDatesAction } from "@/modules/tasks/actions";
import {
  auditDateChange,
  changeTaskDatesWithSegments,
} from "@/modules/tasks/date-change-server";
import { getTask } from "@/modules/tasks/store";

const SOT = new Set(["schedule_scenarios", "schedule_scenario_dates", "task_segments"]);

async function hydrate() {
  await reloadSqlCollections(SOT);
}

const scopeSchema = z.object({
  projectId: z.string().optional(),
  masterId: z.string().optional(),
});

export async function getWhatIfAction(input: {
  projectId?: string;
  masterId?: string;
}) {
  const session = await requireSession();
  await requirePermission(session, "schedule.view");
  await hydrate();
  const parsed = scopeSchema.safeParse(input);
  if (!parsed.success) return { scenario: null, overlay: [] };
  const draft = getDraftScenario({
    org_id: session.org_id,
    project_id: parsed.data.projectId ?? null,
    master_id: parsed.data.masterId ?? null,
  });
  if (!draft) return { scenario: null, overlay: [] };
  return scenarioView(draft.id);
}

export async function ensureWhatIfAction(input: {
  projectId?: string;
  masterId?: string;
}) {
  const session = await requireSession();
  await requirePermission(session, "schedule.manage");
  await hydrate();
  const parsed = scopeSchema.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid" };
  if (!parsed.data.projectId && !parsed.data.masterId) {
    return { ok: false as const, error: "invalid" };
  }
  const scenario = ensureDraftScenario({
    org_id: session.org_id,
    project_id: parsed.data.projectId ?? null,
    master_id: parsed.data.masterId ?? null,
    created_by: session.sub,
  });
  revalidateWhatIf(parsed.data);
  await flushPersistence(null);
  return { ok: true as const, scenario, overlay: overlayForScenario(scenario.id) };
}

export async function setWhatIfDateAction(input: {
  scenarioId: string;
  taskId: string;
  start_date: string;
  end_date: string | null;
}) {
  const session = await requireSession();
  await requirePermission(session, "schedule.manage");
  await hydrate();
  const task = getTask(input.taskId);
  if (!task) return { ok: false as const, error: "not_found" };
  if (task.date_locked) return { ok: false as const, error: "date_locked" };
  const rows = setScenarioDate({
    scenario_id: input.scenarioId,
    task_id: input.taskId,
    start_date: input.start_date,
    end_date: input.end_date,
  });
  if (!rows) return { ok: false as const, error: "not_found" };
  // Moved by hand: a levelling split no longer fits; its stored pieces move with it.
  setTaskSegments(task, [], input.scenarioId);
  revalidatePath(`/projects/${task.project_id}/schedule`);
  await flushPersistence(null);
  return {
    ok: true as const,
    overlay: overlayForScenario(input.scenarioId),
  };
}

export async function discardWhatIfAction(scenarioId: string) {
  const session = await requireSession();
  await requirePermission(session, "schedule.manage");
  await hydrate();
  const view = scenarioView(scenarioId);
  const ok = discardScenario(scenarioId);
  if (view?.scenario.project_id) {
    revalidatePath(`/projects/${view.scenario.project_id}/schedule`);
  }
  if (view?.scenario.master_id) {
    revalidatePath(`/masters/${view.scenario.master_id}`);
  }
  await flushPersistence(null);
  return { ok };
}

const taskReasonsSchema = z
  .record(z.string().min(1), z.string().trim().max(500))
  .optional();

/** The shared reason, then this task's own ("Resource levelling: Delayed 3 …"). */
function promoteReason(reason: string, own: string | undefined) {
  const text = own?.trim() ? `${reason}: ${own.trim()}` : reason;
  return text.length > 500 ? `${text.slice(0, 499)}…` : text;
}

export async function promoteWhatIfAction(input: {
  scenarioId: string;
  reason: string;
  /** Per-task detail added to the reason (levelling explains each move). */
  reasons?: Record<string, string>;
}) {
  const session = await requireSession();
  await requirePermission(session, "schedule.manage");
  await hydrate();
  const reason = input.reason.trim();
  if (!reason) return { ok: false as const, error: "reason_required", promoted: 0 };
  const parsedReasons = taskReasonsSchema.safeParse(input.reasons);
  const reasons = parsedReasons.success ? (parsedReasons.data ?? {}) : {};
  const view = scenarioView(input.scenarioId);
  if (!view) return { ok: false as const, error: "not_found", promoted: 0 };
  let promoted = 0;
  const errors: string[] = [];
  for (const row of view.overlay.filter((o) => o.wouldMove)) {
    const task = getTask(row.task_id);
    if (!task) continue;
    if (row.draftSegments) {
      // Levelling split this task: its dates and pieces change together.
      await requirePermission(session, "schedule.edit", {
        projectId: task.project_id,
        entityType: "task",
        entityId: task.id,
      });
      const res = changeTaskDatesWithSegments({
        task,
        start_date: row.start,
        end_date: row.finish,
        reason: promoteReason(reason, reasons[row.task_id]),
        source: "what-if",
        actor: { id: session.sub, name: session.full_name },
        expectedVersion: task.version,
        segments: row.segments ?? [],
      });
      if (res.ok) {
        await auditDateChange(session, res);
        promoted += 1;
      } else if (res.error === "unchanged") {
        // Same span, new pauses only.
        setTaskSegments(task, row.segments ?? []);
        promoted += 1;
      } else {
        errors.push(res.error === "date_locked" ? `${task.title}: dates are locked` : `${task.title}: ${res.error}`);
      }
      continue;
    }
    const res = await changeTaskDatesAction({
      taskId: row.task_id,
      version: task.version,
      start_date: row.start,
      end_date: row.finish,
      reason: promoteReason(reason, reasons[row.task_id]),
      source: "what-if",
    });
    if (res.ok) promoted += 1;
    else errors.push(res.message ?? res.error);
  }
  discardScenario(input.scenarioId);
  if (view.scenario.project_id) {
    revalidatePath(`/projects/${view.scenario.project_id}/schedule`);
  }
  if (view.scenario.master_id) {
    revalidatePath(`/masters/${view.scenario.master_id}`);
  }
  await flushPersistence(null);
  return { ok: true as const, promoted, errors };
}

function revalidateWhatIf(input: { projectId?: string; masterId?: string }) {
  if (input.projectId) revalidatePath(`/projects/${input.projectId}/schedule`);
  if (input.masterId) revalidatePath(`/masters/${input.masterId}`);
}
