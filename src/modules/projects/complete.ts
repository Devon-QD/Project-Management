import { projectKpis } from "@/lib/dashboard/kpis";
import { baselineDatesFor } from "@/modules/schedule/baselines";
import { persistGlobal } from "@/lib/persistence/state";
import { scheduleVariance, tzDateIso } from "@/lib/schedule/progress";
import { projectLedger } from "@/modules/budget/ledger";
import { closeOutFidicOnComplete } from "@/modules/contracts/close-out";
import {
  listContracts,
  listProjectDeadlines,
  upsertContract,
} from "@/modules/contracts/store";
import { listPOs, type PurchaseOrder } from "@/modules/procurement/store";
import { getProject, type Project } from "@/modules/projects/store";
import { listRuns } from "@/modules/reports/store";
import { isComplete } from "@/modules/tasks/overdue";
import { listTasks, type Task } from "@/modules/tasks/store";

export type ProjectCompletionSnapshot = {
  completed_at: string;
  schedule: {
    pctComplete: number;
    pctCompleteExact: number;
    plannedPct: number;
    spi: number;
    svDays: number;
    taskCount: number;
    doneCount: number;
    start_date: string | null;
    end_date: string | null;
  };
  budget: {
    original: number;
    revised: number;
    forecast: number;
    committed: number;
  };
  cost: {
    actual: number;
  };
  last_report: {
    id: string;
    title: string;
    created_at: string;
    period_start: string | null;
    period_end: string | null;
  } | null;
};

/** Open POs are not closed on complete — they remain for close-out. */
export const OPEN_PO_STATUSES = new Set<PurchaseOrder["status"]>([
  "draft",
  "pending_approval",
  "approved",
  "sent",
  "partially_received",
]);

export function isOpenPurchaseOrder(
  po: Pick<PurchaseOrder, "status">
): boolean {
  return OPEN_PO_STATUSES.has(po.status);
}

/** Active portfolio / My Work: not completed or cancelled. */
export function isActivePortfolioProject(
  project: Pick<Project, "status" | "deleted_at">
): boolean {
  if (project.deleted_at) return false;
  return project.status !== "completed" && project.status !== "cancelled";
}

/** Live (non-deleted) tasks that fail `isComplete` (done/cancelled/N/A or 100%). */
export type IncompleteProjectTask = {
  id: string;
  title: string;
  wbs_code: string | null;
  status: Task["status"];
  progress: number;
};

export const INCOMPLETE_TASK_PREVIEW = 8;

function wbsSortKey(code: string | null) {
  return (code ?? "").split(".").map((part) => part.padStart(6, "0")).join(".");
}

export function listIncompleteProjectTasks(
  projectId: string
): IncompleteProjectTask[] {
  return listTasks(projectId)
    .filter((task) => !isComplete(task))
    .map((task) => ({
      id: task.id,
      title: task.title,
      wbs_code: task.wbs_code ?? null,
      status: task.status,
      progress: task.progress,
    }))
    .sort((a, b) => {
      const wbs = wbsSortKey(a.wbs_code).localeCompare(wbsSortKey(b.wbs_code));
      return wbs || a.title.localeCompare(b.title);
    });
}

export function formatIncompleteCompleteError(
  incomplete: IncompleteProjectTask[]
) {
  const n = incomplete.length;
  const noun = n === 1 ? "task is" : "tasks are";
  const shown = incomplete.slice(0, INCOMPLETE_TASK_PREVIEW);
  const names = shown.map((task) =>
    task.wbs_code ? `${task.wbs_code} ${task.title}` : task.title
  );
  const more =
    n > shown.length ? `; +${n - shown.length} more` : "";
  return `Cannot mark complete: ${n} live ${noun} not complete (${names.join("; ")}${more}).`;
}

export function buildCompletionSnapshot(
  project: Project,
  at = new Date()
): ProjectCompletionSnapshot {
  const asOf = tzDateIso(at);
  const tasks = listTasks(project.id);
  const baseline = baselineDatesFor(tasks);
  const kpis = projectKpis(tasks, baseline, asOf);
  const sv = scheduleVariance(tasks, { asOf, baseline: baseline ?? undefined });
  const ledger = projectLedger(project.id);
  const last = listRuns(project.id)[0] ?? null;
  return {
    completed_at: at.toISOString(),
    schedule: {
      pctComplete: kpis.pctComplete,
      pctCompleteExact: kpis.pctCompleteExact,
      plannedPct: sv.plannedPct,
      spi: Number(sv.spi.toFixed(3)),
      svDays: sv.svDays,
      taskCount: kpis.taskCount,
      doneCount: kpis.doneCount,
      start_date: project.start_date,
      end_date: project.end_date,
    },
    budget: {
      original: ledger.totals.original,
      revised: ledger.totals.revised,
      forecast: ledger.totals.forecast,
      committed: ledger.totals.committed,
    },
    cost: { actual: ledger.totals.actual },
    last_report: last
      ? {
          id: last.id,
          title: last.title,
          created_at: last.created_at,
          period_start: last.period_start ?? null,
          period_end: last.period_end ?? null,
        }
      : null,
  };
}

function lockFidicTimeBarDates(projectId: string) {
  for (const task of listTasks(projectId)) {
    if (!task.is_time_bar) continue;
    if (task.date_locked) continue;
    task.date_locked = true;
    task.version += 1;
    task.updated_at = new Date().toISOString();
  }
  for (const deadline of listProjectDeadlines(projectId)) {
    if (deadline.consequence !== "time_bar") continue;
    deadline.dates_locked = true;
    deadline.extra = { ...deadline.extra, dates_locked: true };
  }
  const now = new Date().toISOString();
  for (const contract of listContracts(projectId)) {
    if (contract.locked_at) continue;
    upsertContract({
      ...contract,
      locked_at: now,
      locked_by: "project.completed",
    });
  }
}

export function completeProject(projectId: string): {
  ok: true;
  project: Project;
  snapshot: ProjectCompletionSnapshot;
  already: boolean;
  openPos: PurchaseOrder[];
  fidic: ReturnType<typeof closeOutFidicOnComplete> | null;
} | { ok: false; error: string; incomplete?: IncompleteProjectTask[] } {
  const project = getProject(projectId);
  if (!project) return { ok: false, error: "Project not found" };
  if (project.status === "completed" && project.completion_snapshot) {
    return {
      ok: true,
      project,
      snapshot: project.completion_snapshot,
      already: true,
      openPos: listPOs({ project_id: projectId }).filter(isOpenPurchaseOrder),
      fidic: null,
    };
  }

  const incomplete = listIncompleteProjectTasks(projectId);
  if (incomplete.length) {
    return {
      ok: false,
      error: formatIncompleteCompleteError(incomplete),
      incomplete,
    };
  }

  const snapshot = buildCompletionSnapshot(project);
  project.status = "completed";
  project.completed_at = snapshot.completed_at;
  project.completion_snapshot = snapshot;
  project.version += 1;
  lockFidicTimeBarDates(projectId);
  const fidic = closeOutFidicOnComplete(projectId);
  persistGlobal().kick?.();

  const openPos = listPOs({ project_id: projectId }).filter(isOpenPurchaseOrder);
  return { ok: true, project, snapshot, already: false, openPos, fidic };
}
