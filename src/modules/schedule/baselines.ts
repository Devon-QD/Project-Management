import { persistentArray, touch } from "@/lib/persistence/state";
import { rollUp, weekStart, type CostLoadingResult } from "@/lib/schedule/cost-loading";
import { withSummaryDates } from "@/lib/schedule/summary-dates";
import type { BaselineDates } from "@/lib/schedule/progress";
import type { Baseline, BaselineCosts, BaselineTask } from "@/modules/schedule/baselines-shared";
import type { Task } from "@/modules/tasks/store";

export {
  BASELINE_SLOTS,
  baselineSlotLabel,
  type Baseline,
  type BaselineCosts,
  type BaselineTask,
} from "@/modules/schedule/baselines-shared";

/** Duration, work and cost per task, and the cost by day, to keep with a baseline. */
export type BaselineFigures = {
  tasks: Map<string, { duration: number | null; work: number | null; cost: number | null }>;
  costs: BaselineCosts | null;
};

function taskEntry(t: Task, figures?: BaselineFigures | null): BaselineTask {
  const f = figures?.tasks.get(t.id);
  return {
    id: t.id,
    start_date: t.start_date,
    end_date: t.end_date,
    ...(f ? { duration: f.duration, work: f.work, cost: f.cost } : {}),
  };
}

/**
 * Now, or just after the project's newest baseline: several made in one go
 * (an import's Baseline 1–10, then its own) keep their order, so "the
 * latest" is the one made last.
 */
function nextStamp(projectId: string, at = new Date()): string {
  let last = "";
  for (const b of baselines) if (b.project_id === projectId && b.created_at > last) last = b.created_at;
  const now = at.toISOString();
  if (!last || now > last) return now;
  return new Date(Date.parse(last) + 1).toISOString();
}

/** A number taken by a newer baseline leaves the older one unnumbered, as in Project. */
function takeSlot(projectId: string, slot: number | null | undefined) {
  if (slot == null) return;
  for (const b of baselines) if (b.project_id === projectId && b.slot === slot) b.slot = null;
}

const baselines: Baseline[] = persistentArray<Baseline>("schedule_baselines", () => []);

export function createBaseline(
  projectId: string,
  name: string,
  tasks: Task[],
  extra?: {
    kind?: Baseline["kind"];
    contract_id?: string | null;
    /** Duration, work and cost to keep (1.38): `baselineFigures`. */
    figures?: BaselineFigures | null;
    slot?: number | null;
    /** A task's entry in place of its live dates (a Project file's baseline). */
    entry?: (t: Task) => BaselineTask | null;
  }
) {
  takeSlot(projectId, extra?.slot);
  const row: Baseline = {
    id: crypto.randomUUID(),
    org_id: tasks[0]?.org_id ?? null,
    project_id: projectId,
    name,
    created_at: nextStamp(projectId),
    kind: extra?.kind ?? "manual",
    contract_id: extra?.contract_id ?? null,
    slot: extra?.slot ?? null,
    costs: extra?.figures?.costs ?? null,
    tasks: withSummaryDates(tasks).map((t) => extra?.entry?.(t) ?? taskEntry(t, extra?.figures)),
  };
  baselines.push(row);
  touch("schedule_baselines");
  return row;
}

/** The newest baseline (what the Gantt, earned value and the Baseline fields compare with). */
export function latestBaselineOf(projectId: string): Baseline | null {
  let best: Baseline | null = null;
  for (const b of baselines) {
    if (b.project_id !== projectId) continue;
    if (!best || b.created_at >= best.created_at) best = b;
  }
  return best;
}

/** Dates by task, kept per baseline: health is worked out for every project on each list. */
const datesOf = new WeakMap<BaselineTask[], BaselineDates>();

function baselineDates(b: Baseline): BaselineDates {
  let dates = datesOf.get(b.tasks);
  if (!dates) {
    dates = new Map(b.tasks.map((t) => [t.id, { start: t.start_date, end: t.end_date }]));
    datesOf.set(b.tasks, dates);
  }
  return dates;
}

/**
 * The dates these tasks are measured against: the newest baseline of each
 * project they belong to (several in a master schedule). Null when none of
 * the projects has one.
 */
export function baselineDatesFor(tasks: readonly Pick<Task, "project_id">[]): BaselineDates | null {
  const found: BaselineDates[] = [];
  for (const id of new Set(tasks.map((t) => t.project_id))) {
    const b = latestBaselineOf(id);
    if (b) found.push(baselineDates(b));
  }
  if (found.length < 2) return found[0] ?? null;
  return new Map(found.flatMap((m) => [...m]));
}

/** The newest baseline with this Project number. */
export function baselineInSlot(projectId: string, slot: number): Baseline | null {
  let best: Baseline | null = null;
  for (const b of baselines) {
    if (b.project_id !== projectId || b.slot !== slot) continue;
    if (!best || b.created_at >= best.created_at) best = b;
  }
  return best;
}

export function listBaselines(projectId: string) {
  return baselines.filter((b) => b.project_id === projectId);
}

/**
 * A saved baseline exists (a Save baseline, or one an import brought).
 * Until then a date change needs no reason (1.33): the programme is
 * still being drafted.
 */
export function projectHasBaseline(projectId: string) {
  return baselines.some((b) => b.project_id === projectId);
}

/** Restore a named baseline snapshot (e.g. from a `.pmtu` package). */
export function addBaselineSnapshot(input: {
  project_id: string;
  org_id?: string | null;
  name: string;
  created_at?: string;
  kind?: Baseline["kind"];
  slot?: number | null;
  costs?: BaselineCosts | null;
  tasks: Baseline["tasks"];
}) {
  takeSlot(input.project_id, input.slot);
  const row: Baseline = {
    id: crypto.randomUUID(),
    org_id: input.org_id ?? null,
    project_id: input.project_id,
    name: input.name,
    created_at: input.created_at ?? new Date().toISOString(),
    kind: input.kind ?? "manual",
    contract_id: null,
    slot: input.slot ?? null,
    costs: input.costs ?? null,
    tasks: input.tasks.map((t) => ({
      id: t.id,
      start_date: t.start_date,
      end_date: t.end_date,
      ...(t.duration != null || t.work != null || t.cost != null
        ? { duration: t.duration ?? null, work: t.work ?? null, cost: t.cost ?? null }
        : {}),
    })),
  };
  baselines.push(row);
  return row;
}

export function removeBaselines(ids: string[]) {
  const set = new Set(ids);
  for (let i = baselines.length - 1; i >= 0; i--) {
    if (set.has(baselines[i]!.id)) baselines.splice(i, 1);
  }
  touch("schedule_baselines");
}

/** A baseline's kept cost as cost-loading figures (what earned value reads); null before 1.38. */
export function storedBaselineCost(b: Pick<Baseline, "costs" | "tasks">): CostLoadingResult | null {
  const c = b.costs;
  if (!c) return null;
  const byTask: Record<string, number> = {};
  for (const t of b.tasks) if (typeof t.cost === "number" && t.cost > 0) byTask[t.id] = t.cost;
  return {
    total: c.total,
    byTask,
    byCostCode: { ...c.by_cost_code },
    uncoded: c.uncoded,
    byWeek: rollUp(c.by_day, weekStart).map((w) => ({ week: w.key, cost: w.cost })),
    byDay: c.by_day,
    byAssignment: [],
    undated: c.undated,
  };
}
