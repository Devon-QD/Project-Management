import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireProjectOrNotFound } from "@/lib/live/resolve-project";
import { refreshTasksNow } from "@/lib/persistence/sync";

import { PageShell } from "@/components/page-shell";
import { listLocalUsers } from "@/lib/auth/local-users";
import { tzDateIso } from "@/lib/schedule/progress";
import { requireSession } from "@/modules/auth/actions";
import { listProjectMembers } from "@/modules/projects/store";
import {
  listCalendars,
  workCalendarOf,
} from "@/modules/schedule/import/store";
import { listTasks } from "@/modules/tasks/store";
import { packTasks } from "@/modules/tasks/task-sync";
import {
  WorkloadView,
  type WorkloadPersonSeed,
} from "@/modules/tasks/workload-view";
import { DEFAULT_HOURS_PER_DAY } from "@/modules/tasks/workload";
import { projectCalendarOf } from "@/lib/schedule/elapsed";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = { params: Promise<{ id: string }> };

export default async function ProjectWorkloadPage({ params }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "tasks.view");
  const { id } = await params;
  await requireProjectOrNotFound(id);
  await refreshTasksNow();

  const tasks = listTasks(id);
  const members = listProjectMembers(id);
  const users = listLocalUsers().filter((u) => u.org_id === session.org_id);
  const userById = new Map(users.map((u) => [u.id, u]));

  const people: WorkloadPersonSeed[] = members.map((m) => {
    const u = userById.get(m.user_id);
    return {
      user_id: m.user_id,
      user_name: m.user_name || u?.full_name || "Unknown",
      weekly_capacity_hours: u?.weekly_capacity_hours ?? 40,
    };
  });

  // Assignees not on the project team still appear (capacity from user row).
  for (const t of tasks) {
    if (!t.assignee_id) continue;
    if (people.some((p) => p.user_id === t.assignee_id)) continue;
    const u = userById.get(t.assignee_id);
    people.push({
      user_id: t.assignee_id,
      user_name: t.assignee_name || u?.full_name || "Unknown",
      weekly_capacity_hours: u?.weekly_capacity_hours ?? 40,
    });
  }

  const calendars = listCalendars(id);
  const projectCal =
    projectCalendarOf(calendars);
  const hoursPerDay = projectCal?.hours_per_day ?? DEFAULT_HOURS_PER_DAY;
  const workCalendar = projectCal ? workCalendarOf(projectCal) : null;

  const calendarsById: Record<string, ReturnType<typeof workCalendarOf>> = {};
  const calendarHoursById: Record<string, number> = {};
  for (const c of calendars) {
    calendarsById[c.id] = workCalendarOf(c);
    calendarHoursById[c.id] = c.hours_per_day || DEFAULT_HOURS_PER_DAY;
  }

  return (
    <PageShell width="wide" rhythm="dense">
      <WorkloadView
        projectId={id}
        initialTasks={packTasks(tasks)}
        people={people}
        role={session.role_name}
        actorId={session.sub}
        today={tzDateIso()}
        hoursPerDay={hoursPerDay}
        workCalendar={workCalendar}
        calendarsById={calendarsById}
        calendarHoursById={calendarHoursById}
      />
    </PageShell>
  );
}
