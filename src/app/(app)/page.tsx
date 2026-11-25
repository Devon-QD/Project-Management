import Link from "next/link";

import { PageHeader } from "@/components/page-header";
import { portfolioSummary } from "@/lib/dashboard/kpis";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { listProjects } from "@/modules/projects/store";
import { listTasks } from "@/modules/tasks/store";

export default async function PortfolioPage() {
  const session = await requireSession();
  await requirePermission(session, "projects.view");
  const projects = listProjects();
  const tasksByProject = new Map(
    projects.map((p) => [p.id, listTasks(p.id)] as const)
  );
  const rows = portfolioSummary(projects, tasksByProject);

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title="Portfolio"
        description="Schedule health across projects."
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-lg border p-4">
          <div className="text-muted-foreground text-xs">Projects</div>
          <div className="font-heading text-3xl font-bold">{rows.length}</div>
        </div>
        <div className="rounded-lg border p-4">
          <div className="text-muted-foreground text-xs">On track</div>
          <div className="font-heading text-3xl font-bold">
            {rows.filter((r) => r.health === "green").length}
          </div>
        </div>
        <div className="rounded-lg border p-4">
          <div className="text-muted-foreground text-xs">At risk</div>
          <div className="font-heading text-3xl font-bold">
            {rows.filter((r) => r.health !== "green").length}
          </div>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b">
              <th className="py-2 pr-3">Project</th>
              <th className="py-2 pr-3">% Complete</th>
              <th className="py-2 pr-3">Health</th>
              <th className="py-2 pr-3">Tasks</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={4} className="text-muted-foreground py-6">
                  No projects yet — create one from a template.
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r.id} className="border-b">
                  <td className="py-2 pr-3">
                    <Link href={`/projects/${r.id}`} className="hover:underline">
                      {r.code} · {r.name}
                    </Link>
                  </td>
                  <td className="py-2 pr-3">{r.pctComplete}%</td>
                  <td className="py-2 pr-3 capitalize">{r.health}</td>
                  <td className="py-2 pr-3">
                    {r.doneCount}/{r.taskCount}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
