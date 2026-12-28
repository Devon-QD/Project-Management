import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireProjectOrNotFound } from "@/lib/live/resolve-project";
import { refreshTasksNow } from "@/lib/persistence/sync";

import { PageShell } from "@/components/page-shell";
import { tzDateIso } from "@/lib/schedule/progress";
import { requireSession } from "@/modules/auth/actions";
import { taskNoteLinks } from "@/modules/notes/task-links";
import { listTasks } from "@/modules/tasks/store";
import { packTasks } from "@/modules/tasks/task-sync";
import { TaskTable } from "@/modules/tasks/task-table";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = { params: Promise<{ id: string }> };

export default async function ProjectTasksPage({ params }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "tasks.view");
  const { id } = await params;
  await requireProjectOrNotFound(id);
  await refreshTasksNow();
  const tasks = listTasks(id);

  return (
    <PageShell width="full" unpadded className="gap-0">
      <h2 className="sr-only">Tasks</h2>
      <TaskTable
        projectId={id}
        initialTasks={packTasks(tasks)}
        role={session.role_name}
        actorId={session.sub}
        today={tzDateIso()}
        noteLinks={taskNoteLinks(id)}
      />
    </PageShell>
  );
}
