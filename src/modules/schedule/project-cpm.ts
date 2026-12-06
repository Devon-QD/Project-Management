/**
 * The Schedule page's CPM for one project: durations on each task's
 * calendar, typed links with lag, constraints and deadlines. The Gantt and
 * formula fields ([Total Slack], [Critical]) both use it, so they agree.
 */
import {
  cpmConstraintOffset,
  cpmDeadlineOffset,
  cpmLinks,
  cpmTaskDuration,
  type CpmResult,
  type CpmTask,
} from "@/lib/schedule/cpm";
import { cpmFull, updateCpm, type CpmState } from "@/lib/schedule/cpm-graph";
import { deadlineDate } from "@/lib/schedule/deadline";
import { memoTaskWorkCalendar } from "@/modules/schedule/import/store";
import { projectHoursPerDay, taskHoursPerDay } from "@/modules/schedule/part-day-server";
import type { Task } from "@/modules/tasks/store";

/**
 * Each worker keeps the last CPM state of its most recently used projects,
 * so the next calculation re-propagates only from the tasks that changed
 * (`updateCpm`: always the same results as a full pass, tested). About
 * 1.2 MiB per 5,000-task project.
 */
const STATES_KEY = Symbol.for("pm-tu.project-cpm.states");
const MAX_STATES = 16;

function states(): Map<string, CpmState> {
  const g = globalThis as typeof globalThis & { [STATES_KEY]?: Map<string, CpmState> };
  return (g[STATES_KEY] ??= new Map());
}

function cpmFor(projectId: string, input: CpmTask[]): CpmResult[] {
  const map = states();
  const prev = map.get(projectId);
  const state = prev ? updateCpm(prev, input) : cpmFull(input);
  map.delete(projectId);
  map.set(projectId, state);
  while (map.size > MAX_STATES) map.delete(map.keys().next().value!);
  // A fresh array: callers may sort or filter it; result objects are read-only.
  return state.results.slice();
}

/** Drop kept CPM state (tests; a project deleted). */
export function forgetProjectCpm(projectId?: string) {
  if (projectId) states().delete(projectId);
  else states().clear();
}

export function projectCpm(
  projectId: string,
  tasks: readonly Task[],
  contractDeadlines: Readonly<Record<string, string>>
): CpmResult[] {
  const origin = tasks
    .map((t) => t.start_date)
    .filter((d): d is string => Boolean(d))
    .sort()[0];
  const calFor = memoTaskWorkCalendar(projectId);
  const lagHpd = projectHoursPerDay(projectId);
  return cpmFor(
    projectId,
    tasks.map((t) => ({
      id: t.id,
      // Part-day tasks (1.25) take fractional working days; whole days as before.
      duration_days: cpmTaskDuration(
        t,
        calFor(t.calendar_id),
        t.start_time || t.end_time ? taskHoursPerDay(projectId, t.calendar_id) : null
      ),
      links: cpmLinks(t.dependencies, lagHpd),
      constraint: {
        type: t.constraint_type,
        offset: origin
          ? cpmConstraintOffset(origin, t.constraint_type, t.constraint_date, calFor(t.calendar_id))
          : null,
      },
      deadline: origin
        ? cpmDeadlineOffset(origin, deadlineDate(t, contractDeadlines), calFor(t.calendar_id))
        : null,
    }))
  );
}
