/**
 * `task_segments`: the pieces of split tasks (lib/schedule/segments.ts).
 *
 * A task with no rows is not split. Rows with a `scenario_id` are a what-if
 * draft's (levelling that splits); they never feed the live schedule and go
 * when the draft is applied or discarded.
 */
import { persistGlobal, persistentArray, touch } from "@/lib/persistence/state";
import {
  SEGMENT_SOURCES,
  type SegmentSource,
  type TaskSegment,
} from "@/lib/schedule/segments";

export type TaskSegmentRow = {
  id: string;
  org_id?: string | null;
  project_id: string;
  task_id: string;
  /** Null = the task's own pieces. */
  scenario_id?: string | null;
  seq: number;
  /** YYYY-MM-DD. */
  start: string;
  /** YYYY-MM-DD, inclusive. */
  finish: string;
  reason?: string | null;
  source?: SegmentSource | null;
};

const rows: TaskSegmentRow[] = persistentArray<TaskSegmentRow>("task_segments", () => []);

function kick() {
  touch("task_segments");
  persistGlobal().kick?.();
}

function dayOf(v: unknown): string | null {
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.toISOString().slice(0, 10) : null;
  const s = String(v ?? "");
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

function toSegment(r: TaskSegmentRow): TaskSegment | null {
  const start = dayOf(r.start);
  const finish = dayOf(r.finish);
  if (!start || !finish) return null;
  return {
    start,
    finish,
    reason: r.reason ?? null,
    source: (SEGMENT_SOURCES as readonly unknown[]).includes(r.source) ? r.source! : null,
  };
}

function sameScenario(r: TaskSegmentRow, scenarioId: string | null) {
  return (r.scenario_id ?? null) === scenarioId;
}

function ordered(list: TaskSegmentRow[]): TaskSegment[] {
  return list
    .sort((a, b) => a.seq - b.seq || String(a.start).localeCompare(String(b.start)))
    .map(toSegment)
    .filter((s): s is TaskSegment => s != null);
}

/** A task's pieces in order (the draft's when `scenarioId` is given). Empty = not split. */
export function listTaskSegments(taskId: string, scenarioId: string | null = null): TaskSegment[] {
  return ordered(rows.filter((r) => r.task_id === taskId && sameScenario(r, scenarioId)));
}

/**
 * Pieces by task id for split tasks only (tasks with fewer than two pieces
 * are left out). `projectIds` null = every project.
 */
export function segmentsByTask(
  projectIds?: readonly string[] | null,
  scenarioId: string | null = null
): Map<string, TaskSegment[]> {
  const set = projectIds ? new Set(projectIds) : null;
  const grouped = new Map<string, TaskSegmentRow[]>();
  for (const r of rows) {
    if (!sameScenario(r, scenarioId)) continue;
    if (set && !set.has(r.project_id)) continue;
    const list = grouped.get(r.task_id) ?? [];
    list.push(r);
    grouped.set(r.task_id, list);
  }
  const out = new Map<string, TaskSegment[]>();
  for (const [taskId, list] of grouped) {
    const segs = ordered(list);
    if (segs.length >= 2) out.set(taskId, segs);
  }
  return out;
}

/**
 * Replace a task's pieces (fewer than two clears them: the task is in one
 * piece). Callers pass tidy pieces (`normalizeSegments`).
 */
export function setTaskSegments(
  task: { id: string; org_id?: string | null; project_id: string },
  segments: readonly TaskSegment[],
  scenarioId: string | null = null
) {
  let changed = false;
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]!;
    if (r.task_id === task.id && sameScenario(r, scenarioId)) {
      rows.splice(i, 1);
      changed = true;
    }
  }
  if (segments.length >= 2) {
    segments.forEach((s, seq) => {
      rows.push({
        id: crypto.randomUUID(),
        org_id: task.org_id ?? null,
        project_id: task.project_id,
        task_id: task.id,
        scenario_id: scenarioId,
        seq,
        start: s.start.slice(0, 10),
        finish: s.finish.slice(0, 10),
        reason: seq === 0 ? null : (s.reason ?? null),
        source: seq === 0 ? null : (s.source ?? "manual"),
      });
    });
    changed = true;
  }
  if (changed) kick();
}

/** Task ids with draft pieces in this scenario. */
export function scenarioSegmentTaskIds(scenarioId: string): Set<string> {
  return new Set(rows.filter((r) => r.scenario_id === scenarioId).map((r) => r.task_id));
}

/** Drop a what-if draft's pieces (the draft was applied or discarded). */
export function clearScenarioSegments(scenarioId: string) {
  let changed = false;
  for (let i = rows.length - 1; i >= 0; i--) {
    if (rows[i]!.scenario_id === scenarioId) {
      rows.splice(i, 1);
      changed = true;
    }
  }
  if (changed) kick();
}

/** A project's own pieces as rows (snapshots and backups). */
export function listProjectSegmentRows(projectId: string): TaskSegmentRow[] {
  return rows.filter((r) => r.project_id === projectId && !r.scenario_id);
}
