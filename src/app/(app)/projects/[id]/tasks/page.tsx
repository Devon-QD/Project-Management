import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import Link from "next/link";
import { notFound } from "next/navigation";

import { requireSession } from "@/modules/auth/actions";
import { getProject } from "@/modules/projects/store";
import { listTasks } from "@/modules/tasks/store";

type Props = { params: Promise<{ id: string }> };

export default async function ProjectTasksPage({ params }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "tasks.view");
  const { id } = await params;
  if (!getProject(id)) notFound();
  const tasks = listTasks(id);

  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex flex-wrap gap-3 text-sm">
        <span className="font-semibold">Table</span>
        <Link href={`/projects/${id}/tasks/board`} className="text-muted-foreground underline">
          Board
        </Link>
      </div>
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b">
            <th className="py-2 pr-3">Task</th>
            <th className="py-2 pr-3">Status</th>
            <th className="py-2 pr-3">Dates</th>
            <th className="py-2 pr-3">%</th>
          </tr>
        </thead>
        <tbody>
          {tasks.map((t) => (
            <tr key={t.id} className="border-b">
              <td className="py-2 pr-3">
                <Link href={`/projects/${id}/tasks?task=${t.id}`} className="hover:underline">
                  {t.title}
                </Link>
              </td>
              <td className="py-2 pr-3">{t.status}</td>
              <td className="py-2 pr-3 text-xs">
                {t.start_date} → {t.end_date}
              </td>
              <td className="py-2 pr-3">{t.progress}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
