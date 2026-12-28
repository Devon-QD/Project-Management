import Link from "next/link";

import { Can } from "@/components/can";
import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { buttonVariants } from "@/components/ui/button";
import { kpiHealthToKey } from "@/components/progress-fill";
import { projectKpis } from "@/lib/dashboard/kpis";
import { baselineDatesFor } from "@/modules/schedule/baselines";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { reloadLiveSessionLists } from "@/lib/live/session-lists";
import { hasPermission } from "@/lib/permissions/check";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { outlookReason, projectOutlook } from "@/lib/schedule/outlook";
import { isoDay, plannedPctAt, projectRowDates, tzDateIso } from "@/lib/schedule/progress";
import { cn } from "@/lib/utils";
import { requireSession } from "@/modules/auth/actions";
import { listProjectsAction } from "@/modules/projects/actions";
import { canDeleteProject } from "@/modules/projects/can-delete";
import { ProjectsList } from "@/modules/projects/projects-list";
import { computeProjectFieldValues } from "@/modules/custom-fields/compute";
import { fieldDefsFor } from "@/modules/custom-fields/store";
import { isFormula } from "@/lib/formula/fields";
import { groupTasksByProject, listAllTasks } from "@/modules/tasks/store";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = { searchParams: Promise<{ status?: string }> };

const STATUS_TABS = [
  { href: "/projects", status: undefined, label: "All" },
  { href: "/projects?status=active", status: "active", label: "Active" },
  { href: "/projects?status=draft", status: "draft", label: "Drafts" },
  {
    href: "/projects?status=completed",
    status: "completed",
    label: "Completed",
  },
] as const;

export default async function ProjectsPage({ searchParams }: Props) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "projects.view");
  await reloadLiveSessionLists();
  const { status: statusRaw } = await searchParams;
  const status = statusRaw?.trim() || undefined;
  const projects = await listProjectsAction(status);
  const liveIds = new Set(projects.map((p) => p.id));
  const tasks = listAllTasks().filter((t) => liveIds.has(t.project_id));
  const byProject = groupTasksByProject(tasks);
  const today = tzDateIso();
  // Project fields (1.22): typed-in and formula, worked out on each load.
  // Formula fields and fields with indicators show as columns; plain typed-in
  // ones (contract no., ward) stay on each project's page.
  const allFieldDefs = fieldDefsFor("project");
  const fieldDefs = allFieldDefs.filter((d) => isFormula(d) || d.indicators);
  const fieldValues = fieldDefs.length
    ? computeProjectFieldValues(projects, (id) => byProject.get(id) ?? [], { defs: allFieldDefs, today })
    : {};

  return (
    <PageShell>
      <PageHeader
        title="Projects"
        actions={
          <>
            {hasPermission(session, "budget.view") ? (
              <Link href="/portfolio" className={buttonVariants({ variant: "outline" })}>
                Portfolio
              </Link>
            ) : null}
            <Can permission="projects.create" role={session.role_name}>
              <Link href="/projects/new" className={buttonVariants()}>
                New project
              </Link>
            </Can>
          </>
        }
      />

      <nav aria-label="Project status" className="bg-muted flex w-fit gap-0.5 rounded-lg p-0.5">
        {STATUS_TABS.map((tab) => {
          const active = (status ?? undefined) === tab.status;
          return (
            <Link
              key={tab.label}
              href={tab.href}
              data-testid={`projects-status-${tab.label.toLowerCase()}`}
              data-active={active ? "true" : undefined}
              className={cn(
                "rounded-md px-3 py-1 text-sm transition-colors",
                active
                  ? "bg-card text-foreground dark:bg-foreground/15 font-semibold shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {tab.label}
            </Link>
          );
        })}
      </nav>

      <ProjectsList
        fields={fieldDefs}
        today={today}
        rows={projects.map((p) => {
          const projectTasks = byProject.get(p.id) ?? [];
          const baseline = baselineDatesFor(projectTasks);
          const kpis = projectKpis(projectTasks, baseline);
          const planned = projectTasks.length ? plannedPctAt(projectTasks, isoDay(today), baseline ?? undefined) : null;
          const outlook = projectOutlook(projectTasks, today);
          const dates = projectRowDates(p, projectTasks);
          return {
            id: p.id,
            code: p.code,
            name: p.name,
            status: p.status,
            health: kpiHealthToKey(kpis.health),
            overdueCount: kpis.overdueCount,
            pctComplete: kpis.pctComplete,
            pctCompleteExact: kpis.pctCompleteExact,
            planned,
            finishNote: outlook.slipDays && outlook.slipDays > 0 ? `${outlook.slipDays} day${outlook.slipDays === 1 ? "" : "s"} late` : "",
            note: outlookReason({ ...kpis, planned }),
            start_date: dates.start_date,
            // Where the schedule finishes, as on the project's overview.
            end_date: outlook.finish ?? dates.end_date,
            canDelete: canDeleteProject(session, p),
            fields: fieldValues[p.id],
          };
        })}
      />
    </PageShell>
  );
}
