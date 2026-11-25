import Link from "next/link";

import { PageHeader } from "@/components/page-header";
import { requireSession } from "@/modules/auth/actions";
import { listAllTasks } from "@/modules/tasks/store";
import { listProjects } from "@/modules/projects/store";

export default async function MyWorkPage() {
  const session = await requireSession();
  const projects = new Map(listProjects().map((p) => [p.id, p]));
  const tasks = listAllTasks().filter(
    (t) =>
      t.assignee_id === session.sub ||
      t.status === "in_progress" ||
      t.status === "todo"
  );

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title="My work"
        description="Tasks across projects that need attention."
      />
      <ul className="divide-y rounded-md border">
        {tasks.length === 0 ? (
          <li className="text-muted-foreground p-4 text-sm">Nothing queued.</li>
        ) : (
          tasks.slice(0, 40).map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 p-3 text-sm">
              <div>
                <Link
                  href={`/projects/${t.project_id}/tasks`}
                  className="font-medium hover:underline"
                >
                  {t.title}
                </Link>
                <div className="text-muted-foreground text-xs">
                  {projects.get(t.project_id)?.name ?? t.project_id} · {t.status}
                </div>
              </div>
              <span className="text-xs">{t.progress}%</span>
            </li>
          ))
        )}
      </ul>
    </div>
  );
}
