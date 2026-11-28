import Link from "next/link";

import { Can } from "@/components/can";
import { FilterBar } from "@/components/filter-bar";
import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { buttonVariants } from "@/components/ui/button";
import { kpiHealthToKey } from "@/components/progress-fill";
import { projectKpis } from "@/lib/dashboard/kpis";
import { projectRowDates } from "@/lib/schedule/progress";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { reloadLiveSessionLists } from "@/lib/live/session-lists";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireSession } from "@/modules/auth/actions";
import {
  listProjectsAction,
  listViewsAction,
} from "@/modules/projects/actions";
import { canDeleteProject } from "@/modules/projects/can-delete";
import { ProjectsList } from "@/modules/projects/projects-list";
import { groupTasksByProject, listAllTasks } from "@/modules/tasks/store";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = { searchParams: Promise<{ status?: string }> };

export default async function ProjectsPage({ searchParams }: Props) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "projects.view");
  await reloadLiveSessionLists();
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
            <Link href="/projects/new" className={buttonVariants()}>
              New project
            </Link>
          </Can>
        }
      />

      <FilterBar>
        <Link
          href="/projects"
          className={
            !status ? "font-semibold underline" : "text-muted-foreground"
          }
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

      <ProjectsList
        rows={(() => {
          const liveIds = new Set(projects.map((p) => p.id));
          const byProject = groupTasksByProject(
            listAllTasks().filter((t) => liveIds.has(t.project_id))
          );
          return projects.map((p) => {
            const tasks = byProject.get(p.id) ?? [];
            const kpis = projectKpis(tasks);
            const dates = projectRowDates(p, tasks);
            return {
              id: p.id,
              code: p.code,
              name: p.name,
              status: p.status,
              health: kpiHealthToKey(kpis.health),
              pctComplete: kpis.pctComplete,
              pctCompleteExact: kpis.pctCompleteExact,
              start_date: dates.start_date,
              end_date: dates.end_date,
              canDelete: canDeleteProject(session, p),
            };
          });
        })()}
      />
    </PageShell>
  );
}
