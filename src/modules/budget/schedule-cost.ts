import {
  costLoad,
  type CostLoadingInput,
  type CostLoadingResult,
  type CostTask,
  type TaskCalendar,
} from "@/lib/schedule/cost-loading";
import { DEFAULT_HOURS_PER_DAY, pickTaskCalendar } from "@/lib/schedule/effort";
import {
  isExcludedFromScheduleWeight,
  tzDateIso,
  type BaselineDates,
} from "@/lib/schedule/progress";
import { toTimedWorkCalendar } from "@/lib/schedule/working-time";
import type { WorkCalendar } from "@/lib/working-days";
import { listBaselines, storedBaselineCost } from "@/modules/schedule/baselines";
import {
  getCalendar,
  listAssignments,
  listCalendars,
  listProjectResourceRates,
  listResources,
  withTypedDays,
} from "@/modules/schedule/import/store";
import { segmentsByTask } from "@/modules/schedule/segments-store";
import { listTasks, type Task } from "@/modules/tasks/store";

/**
 * The project's schedule, read from the stores, as cost-loading input.
 * Cancelled and N/A tasks carry no cost (as they carry no schedule weight).
 * With `dates`, those tasks use the given start/finish (a baseline) and the
 * rest keep their current dates.
 */
export function scheduleCostInput(
  projectId: string,
  opts?: { dates?: BaselineDates; today?: string; tasks?: Task[] }
): CostLoadingInput {
  const live = (opts?.tasks ?? listTasks(projectId)).filter(
    (t) => !isExcludedFromScheduleWeight(t.status)
  );
  const pieces = segmentsByTask([projectId]);
  const tasks: CostTask[] = live.map((t) => {
    const b = opts?.dates?.get(t.id);
    const useBaseline = Boolean(b?.start && b?.end);
    return {
      id: t.id,
      parent_id: t.parent_id,
      start_date: useBaseline ? b!.start : t.start_date,
      end_date: useBaseline ? b!.end : t.end_date,
      cost_code_id: t.cost_code_id ?? null,
      cost_amount: t.cost_amount ?? null,
      // Baselines keep no pieces: a baseline is costed on its dates.
      segments: useBaseline ? null : (pieces.get(t.id) ?? null),
      // Part-day dates (1.25): only the hours worked on the first and last days.
      ...(useBaseline ? {} : { start_time: t.start_time ?? null, end_time: t.end_time ?? null }),
    };
  });
  const calendarOf = new Map(live.map((t) => [t.id, t.calendar_id ?? null]));
  const calendars = listCalendars(projectId);
  const memo = new Map<string, TaskCalendar | null>();
  const calendarFor = (task: CostTask): TaskCalendar | null => {
    const key = calendarOf.get(task.id) ?? "";
    if (!memo.has(key)) {
      const row = pickTaskCalendar(calendars, key || null);
      memo.set(
        key,
        row
          ? {
              calendar: toTimedWorkCalendar(row),
              hoursPerDay: row.hours_per_day || DEFAULT_HOURS_PER_DAY,
              own: Boolean(key) && row.id === key,
            }
          : null
      );
    }
    return memo.get(key) ?? null;
  };
  const resourceCals = new Map<string, WorkCalendar | null>();
  const resourceCalendar = (res: { calendar_id?: string | null }): WorkCalendar | null => {
    const id = res.calendar_id;
    if (!id) return null;
    if (!resourceCals.has(id)) {
      const row = getCalendar(id);
      resourceCals.set(id, row ? toTimedWorkCalendar(row) : null);
    }
    return resourceCals.get(id) ?? null;
  };
  return {
    tasks,
    resources: listResources(projectId),
    assignments: withTypedDays(listAssignments(projectId), [projectId]),
    rates: listProjectResourceRates(projectId),
    calendarFor,
    resourceCalendar,
    today: opts?.today ?? tzDateIso(),
  };
}

/** What the schedule costs on its current dates. */
export function projectScheduleCost(
  projectId: string,
  opts?: { today?: string; tasks?: Task[] }
): CostLoadingResult {
  return costLoad(scheduleCostInput(projectId, opts));
}

/**
 * What the latest saved baseline costs. Since 1.38 a baseline keeps its cost
 * as it was planned (by task and by day), and that is used. An older one
 * has dates only: it is costed on its dates with today's resources and rate
 * tables. Null when there is no baseline or it carries no cost (then earned
 * value falls back to its duration-weighted % method).
 */
export function projectBaselineCost(
  projectId: string,
  opts?: { today?: string; tasks?: Task[] }
): { name: string; created_at: string; cost: CostLoadingResult; kept: boolean } | null {
  const b = [...listBaselines(projectId)].sort((x, y) => y.created_at.localeCompare(x.created_at))[0];
  if (!b) return null;
  const kept = storedBaselineCost(b);
  if (kept) return kept.total > 0 ? { name: b.name, created_at: b.created_at, cost: kept, kept: true } : null;
  const dates: BaselineDates = new Map(
    b.tasks.map((t) => [t.id, { start: t.start_date, end: t.end_date }])
  );
  const cost = costLoad(scheduleCostInput(projectId, { ...opts, dates }));
  if (!(cost.total > 0)) return null;
  return { name: b.name, created_at: b.created_at, cost, kept: false };
}
