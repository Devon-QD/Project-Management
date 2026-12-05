/**
 * The Schedule page's CPM for one project: durations on each task's
 * calendar, typed links with lag, constraints and deadlines. The Gantt and
 * formula fields ([Total Slack], [Critical]) both use it, so they agree.
 */
import {
  computeCpm,
  cpmConstraintOffset,
  cpmDeadlineOffset,
  cpmDurationDays,
  cpmLinks,
  type CpmResult,
} from "@/lib/schedule/cpm";
import { deadlineDate } from "@/lib/schedule/deadline";
import { memoTaskWorkCalendar } from "@/modules/schedule/import/store";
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
  return computeCpm(
    tasks.map((t) => ({
      id: t.id,
      duration_days: cpmDurationDays(t.start_date, t.end_date, calFor(t.calendar_id)),
      links: cpmLinks(t.dependencies),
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
