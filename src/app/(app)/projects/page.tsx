import Link from "next/link";

import { Can } from "@/components/can";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import {
  listProjectsAction,
  listViewsAction,
} from "@/modules/projects/actions";

type Props = { searchParams: Promise<{ status?: string }> };

export default async function ProjectsPage({ searchParams }: Props) {
  const session = await requireSession();
  await requirePermission(session, "projects.view");
  const { status } = await searchParams;
  const [projects, views] = await Promise.all([
    listProjectsAction(status),
    listViewsAction(),
  ]);

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title="Projects"
        description="Portfolio list with saved views and templates."
        actions={
          <Can permission="projects.create" role={session.role_name}>
            <Link
              href="/projects/new"
              className="bg-primary text-primary-foreground inline-flex h-8 items-center rounded-lg px-2.5 text-sm font-medium"
            >
              New project
            </Link>
          </Can>
        }
      />

      <div className="flex flex-wrap gap-2 text-sm">
        <Link
          href="/projects"
          className={!status ? "font-semibold underline" : "text-muted-foreground"}
        >
          All
        </Link>
        {views.map((v) => (
          <Link
            key={v.id}
            href={`/projects?status=${v.filters.status ?? ""}`}
            className={
              status === v.filters.status
                ? "font-semibold underline"
                : "text-muted-foreground"
            }
          >
            {v.name}
          </Link>
        ))}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b">
              <th className="py-2 pr-3">Code</th>
              <th className="py-2 pr-3">Name</th>
              <th className="py-2 pr-3">Status</th>
              <th className="py-2 pr-3">Health</th>
              <th className="py-2 pr-3">Dates</th>
            </tr>
          </thead>
          <tbody>
            {projects.length === 0 ? (
              <tr>
                <td colSpan={5} className="text-muted-foreground py-6">
                  No projects yet. Create one from a template.
                </td>
              </tr>
            ) : (
              projects.map((p) => (
                <tr key={p.id} className="border-b">
                  <td className="py-2 pr-3 font-mono text-xs">{p.code}</td>
                  <td className="py-2 pr-3">
                    <Link
                      href={`/projects/${p.id}`}
                      className="underline-offset-2 hover:underline"
                    >
                      {p.name}
                    </Link>
                  </td>
                  <td className="py-2 pr-3 capitalize">{p.status.replace("_", " ")}</td>
                  <td className="py-2 pr-3 capitalize">{p.health}</td>
                  <td className="py-2 pr-3 text-xs">
                    {p.start_date ?? "—"} → {p.end_date ?? "—"}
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
