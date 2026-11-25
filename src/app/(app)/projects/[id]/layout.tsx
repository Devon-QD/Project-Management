import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { notFound } from "next/navigation";

import {
  ProjectSubNav,
  type ProjectSubNavItem,
} from "@/components/layout/project-sub-nav";
import { PageBreadcrumbs } from "@/components/page-breadcrumbs";
import { pageShellHeaderPadClass } from "@/components/page-shell";
import { cn } from "@/lib/utils";
import { requireSession } from "@/modules/auth/actions";
import { getProjectWorkspaceAction } from "@/modules/projects/actions";
import { canDeleteProject } from "@/modules/projects/can-delete";
import { DeleteProjectButton } from "@/modules/projects/delete-project-button";

type Props = {
  children: React.ReactNode;
  params: Promise<{ id: string }>;
};

export default async function ProjectWorkspaceLayout({
  children,
  params,
}: Props) {
  const [{ id }, session] = await Promise.all([params, requireSession()]);
  await requirePermissionOrRedirect(session, "projects.view");
  const data = await getProjectWorkspaceAction(id);
  if (!data) notFound();
  const { project } = data;

  const overviewHref = `/projects/${id}`;
  // Project secondary nav only — Scale/Extend live under /settings hub.
  const tabs: ProjectSubNavItem[] = [
    { href: overviewHref, label: "Overview" },
    { href: `/projects/${id}/dashboard`, label: "Dashboard" },
    { href: `/projects/${id}/tasks`, label: "Tasks" },
    { href: `/projects/${id}/schedule`, label: "Schedule" },
    { href: `/projects/${id}/team`, label: "Team" },
    { href: `/projects/${id}/budget`, label: "Budget" },
    { href: `/projects/${id}/cost`, label: "Cost" },
    { href: `/projects/${id}/procurement`, label: "Procurement" },
    { href: `/projects/${id}/documents`, label: "Documents" },
    { href: `/projects/${id}/field`, label: "Field" },
    { href: `/projects/${id}/control`, label: "Control" },
    { href: `/projects/${id}/reports`, label: "Reports" },
  ];

  return (
    <div className="flex min-h-full flex-col">
      <div className="border-b">
        <div
          className={cn("mx-auto w-full max-w-7xl", pageShellHeaderPadClass)}
        >
          <div className="mb-4 space-y-2">
            <PageBreadcrumbs
              backHref="/projects"
              backLabel="Projects"
              crumbs={[
                { label: "Projects", href: "/projects" },
                { label: project.name },
              ]}
            />
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-2">
                <p className="text-muted-foreground font-mono text-xs">
                  {project.code}
                </p>
                <h1 className="font-heading text-2xl font-bold tracking-tight">
                  {project.name}
                </h1>
                <p className="text-muted-foreground text-sm capitalize">
                  {project.status.replace("_", " ")} · health {project.health}
                </p>
              </div>
              {canDeleteProject(session, project) ? (
                <DeleteProjectButton
                  projectId={project.id}
                  projectName={project.name}
                  redirectTo="/projects"
                  variant="outline"
                  size="sm"
                />
              ) : null}
            </div>
          </div>
          <ProjectSubNav items={tabs} overviewHref={overviewHref} />
        </div>
      </div>
      <div className="flex-1">{children}</div>
    </div>
  );
}
