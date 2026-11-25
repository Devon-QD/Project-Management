import Link from "next/link";

import { Can } from "@/components/can";
import { FilterBar } from "@/components/filter-bar";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import {
  listProjectsAction,
  listViewsAction,
} from "@/modules/projects/actions";
import { PageShell } from "@/components/page-shell";

export const dynamic = "force-dynamic";
export const revalidate = 0;

import {
  dataTableCompactClass,
  dataTableEmptyClass,
  dataTableHeadClass,
  dataTableRowClass,
  dataTableTdClass,
  dataTableThClass,
} from "@/components/data-table-styles";

type Props = { searchParams: Promise<{ status?: string }> };

export default async function ProjectsPage({ searchParams }: Props) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermission(session, "projects.view");
  const { status } = await searchParams;
  const [projects, views] = await Promise.all([
    listProjectsAction(status),
    listViewsAction(),
  ]);

  return (
    <PageShell>
      <PageHeader
        title="Projects"
        description="Portfolio list with saved views and templates."
        actions={
          <Can permission="projects.create" role={session.role_name}>
            <Link
              href="/projects/new"
              className="bg-primary text-primary-foreground inline-flex h-8 items-center rounded-md px-2.5 text-sm font-medium"
            >
              New project
            </Link>
          </Can>
        }
      />

      <FilterBar>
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
      </FilterBar>

      <Card dense className="overflow-x-auto">
        <table className={dataTableCompactClass}>
          <thead className={dataTableHeadClass}>
            <tr>
              <th className={dataTableThClass}>Code</th>
              <th className={dataTableThClass}>Name</th>
              <th className={dataTableThClass}>Status</th>
              <th className={dataTableThClass}>Health</th>
              <th className={dataTableThClass}>Dates</th>
            </tr>
          </thead>
          <tbody>
            {projects.length === 0 ? (
              <tr>
                <td colSpan={5} className={dataTableEmptyClass}>
                  No projects yet. Create one from a template.
                </td>
              </tr>
            ) : (
              projects.map((p) => (
                <tr key={p.id} className={dataTableRowClass}>
                  <td className={`${dataTableTdClass} font-mono text-xs`}>{p.code}</td>
                  <td className={dataTableTdClass}>
                    <Link
                      href={`/projects/${p.id}`}
                      className="underline-offset-2 hover:underline"
                    >
                      {p.name}
                    </Link>
                  </td>
                  <td className={`${dataTableTdClass} capitalize`}>
                    {p.status.replace("_", " ")}
                  </td>
                  <td className={`${dataTableTdClass} capitalize`}>{p.health}</td>
                  <td className={`${dataTableTdClass} text-xs`}>
                    {p.start_date ?? "—"} → {p.end_date ?? "—"}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </Card>
    </PageShell>
  );
}
