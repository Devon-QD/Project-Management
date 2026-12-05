/**
 * The Schedule page's CPM for one project: durations on each task's
 * calendar, typed links with lag, constraints and deadlines. The Gantt and
 * formula fields ([Total Slack], [Critical]) both use it, so they agree.
 */
import {
  computeCpm,
  cpmConstraintOffset,
  cpmDeadlineOffset,
  cpmLinks,
  cpmTaskDuration,
  type CpmResult,
} from "@/lib/schedule/cpm";
import { deadlineDate } from "@/lib/schedule/deadline";
import { memoTaskWorkCalendar } from "@/modules/schedule/import/store";
import { projectHoursPerDay, taskHoursPerDay } from "@/modules/schedule/part-day-server";
import type { Task } from "@/modules/tasks/store";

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
  return computeCpm(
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
