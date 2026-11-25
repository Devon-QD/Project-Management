import { notFound } from "next/navigation";

import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { getProject } from "@/modules/projects/store";
import { listTasks } from "@/modules/tasks/store";
import { TaskBoard } from "@/modules/tasks/task-board";

type Props = { params: Promise<{ id: string }> };

export default async function TaskBoardPage({ params }: Props) {
  const session = await requireSession();
  await requirePermission(session, "tasks.view");
  const { id } = await params;
  if (!getProject(id)) notFound();
  const tasks = listTasks(id);

  return (
    <div className="p-6">
      <TaskBoard
        projectId={id}
        initialTasks={tasks}
        canEdit={session.role_name !== "Viewer"}
        role={session.role_name}
      />
    </div>
  );
}
