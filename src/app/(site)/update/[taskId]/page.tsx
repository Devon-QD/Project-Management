import { notFound } from "next/navigation";

import { requireProjectOrNotFound } from "@/lib/live/resolve-project";
import { hasPermission } from "@/lib/permissions/check";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { canWriteProject } from "@/lib/permissions/project-acl";
import { canEditTaskAs } from "@/lib/permissions/ui-scope";
import { tzDateIso } from "@/lib/schedule/progress";
import { requireSession } from "@/modules/auth/actions";
import { dueInfo } from "@/modules/tasks/overdue";
import { SiteUpdate } from "@/modules/tasks/site-update";
import { getTask } from "@/modules/tasks/store";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = { params: Promise<{ taskId: string }> };

export default async function SiteUpdatePage({ params }: Props) {
  const session = await requireSession();
  const { taskId } = await params;
  const task = getTask(taskId);
  if (!task || task.deleted_at) notFound();
  const project = await requireProjectOrNotFound(task.project_id, session);
  await requirePermissionOrRedirect(session, "tasks.view");
  const write = canWriteProject(session, project.id);
  return (
    <SiteUpdate
      task={{
        id: task.id,
        project_id: project.id,
        title: task.title,
        progress: task.progress,
        version: task.version,
      }}
      projectName={project.name}
      due={dueInfo(task, tzDateIso())}
      end={task.end_date}
      canProgress={write && canEditTaskAs(session.role_name, session.sub, task)}
      canComment={write}
      canPhoto={write && hasPermission(session, "field.create", { projectId: project.id })}
    />
  );
}
