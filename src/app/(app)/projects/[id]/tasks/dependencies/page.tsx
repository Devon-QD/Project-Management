import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireProjectOrNotFound } from "@/lib/live/resolve-project";
import { refreshTasksNow } from "@/lib/persistence/sync";

import { PageShell } from "@/components/page-shell";
import { tzDateIso } from "@/lib/schedule/progress";
import { requireSession } from "@/modules/auth/actions";
import { projectCpmContext } from "@/modules/schedule/project-cpm";
import { DependencyGraphView } from "@/modules/tasks/dependency-graph-view";
import { listTasks } from "@/modules/tasks/store";
import { packTasks } from "@/modules/tasks/task-sync";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = { params: Promise<{ id: string }> };

export default async function TaskDependenciesPage({ params }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "tasks.view");
  const { id } = await params;
  await requireProjectOrNotFound(id);
  await refreshTasksNow();
  const tasks = listTasks(id);

  return (
    <PageShell width="wide" rhythm="dense">
      <DependencyGraphView
        projectId={id}
        initialTasks={packTasks(tasks)}
        role={session.role_name}
        actorId={session.sub}
        today={tzDateIso()}
        cpmContext={projectCpmContext(id, tasks)}
      />
    </PageShell>
  );
}
