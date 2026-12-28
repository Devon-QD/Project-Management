import { scheduleDateSpan } from "@/lib/schedule/progress";
import { withSummaryDates } from "@/lib/schedule/summary-dates";
import {
  getProject,
  listProjects,
  setProjectDates,
} from "@/modules/projects/store";
import { groupTasksByProject, listAllTasks } from "@/modules/tasks/store";

/**
 * Copy live task min/max onto project rows that have empty start/finish.
 * Does not overwrite dates the wizard or a previous import already stored.
 */
export function fillEmptyProjectDatesFromSchedule(projectId?: string): {
  updated: number;
} {
  const projects = projectId
    ? [getProject(projectId)].filter(
        (p): p is NonNullable<typeof p> => p != null
      )
    : listProjects();
  const byProject = groupTasksByProject(listAllTasks());
  let updated = 0;
  for (const p of projects) {
    if (p.start_date && p.end_date) continue;
    const span = scheduleDateSpan(withSummaryDates(byProject.get(p.id) ?? []));
    const start = p.start_date ?? span.start;
    const end = p.end_date ?? span.end;
    if (!start && !end) continue;
    if (start === p.start_date && end === p.end_date) continue;
    setProjectDates(p.id, { start_date: start, end_date: end });
    updated += 1;
  }
  return { updated };
}
