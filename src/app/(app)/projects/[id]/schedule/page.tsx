import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { notFound } from "next/navigation";

import { roleHasPermission } from "@/lib/permissions/matrix";
import { requireSession } from "@/modules/auth/actions";
import { getProject } from "@/modules/projects/store";
import { getGanttAction } from "@/modules/schedule/actions";
import { GanttView } from "@/modules/schedule/gantt-view";

type Props = { params: Promise<{ id: string }> };

export default async function ProjectSchedulePage({ params }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "schedule.view");
  const { id } = await params;
  if (!getProject(id)) notFound();
  const data = await getGanttAction(id);

  return (
    <div className="flex flex-col gap-4 p-6">
      <h2 className="text-lg font-semibold">Schedule · Gantt</h2>
      <p className="text-muted-foreground text-sm">
        Dependencies drive CPM. Critical path marked ★. Change start date to
        reschedule (duration preserved).
      </p>
      <GanttView
        projectId={id}
        initialTasks={data.tasks}
        initialCpm={data.cpm}
        initialBaselines={data.baselines}
        canEdit={roleHasPermission(session.role_name, "schedule.edit")}
      />
    </div>
  );
}
