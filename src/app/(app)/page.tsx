import { requirePermissionOrRedirect } from "@/lib/permissions/guard";

import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { portfolioSummary } from "@/lib/dashboard/kpis";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { reloadLiveSessionLists } from "@/lib/live/session-lists";
import { filterVisibleProjects } from "@/lib/permissions/project-acl";
import { requireSession } from "@/modules/auth/actions";
import { PortfolioBoard } from "@/modules/projects/portfolio-board";
import { isActivePortfolioProject } from "@/modules/projects/complete";
import { listProjects } from "@/modules/projects/store";
import { tzDateIso } from "@/lib/schedule/progress";
import { dueCounts } from "@/modules/tasks/overdue";
import { listTasks } from "@/modules/tasks/store";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

export default async function PortfolioPage() {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "projects.view");
  await reloadLiveSessionLists();
  const projects = filterVisibleProjects(session, listProjects()).filter(
    isActivePortfolioProject
  );
  const tasksByProject = new Map(
    projects.map((p) => [p.id, listTasks(p.id)] as const)
  );
  const rows = portfolioSummary(projects, tasksByProject);
  const due = dueCounts([...tasksByProject.values()].flat(), tzDateIso());

  return (
    <PageShell>
      <PageHeader
        title="Portfolio"
        description="Schedule health across projects."
      />
      <PortfolioBoard rows={rows} due={due} />
    </PageShell>
  );
}
