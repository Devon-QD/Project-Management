"use client";

import { Suspense } from "react";
import { usePathname } from "next/navigation";

import { HealthBadge } from "@/components/health-badge";
import { ProjectWorkspaceChromeProvider } from "@/components/layout/project-workspace-chrome";
import { ProjectPresence } from "@/components/live/project-presence";
import {
  activeProjectSection,
  isGanttPopoutPath,
} from "@/components/layout/project-section";
import {
  ProjectSubNav,
  type ProjectSubNavItem,
} from "@/components/layout/project-sub-nav";
import { PageBreadcrumbs } from "@/components/page-breadcrumbs";
import { pageShellHeaderPadClass } from "@/components/page-shell";
import type { HealthKey } from "@/lib/design-tokens";
import { presenceViewLabel } from "@/lib/live/presence-types";
import { cn } from "@/lib/utils";
import { ProjectViewSwitcher } from "@/modules/tasks/project-view-switcher";
import {
  matchProjectView,
  type ProjectViewAvailability,
} from "@/modules/tasks/project-views";

export type { ProjectSubNavItem };

type ProjectWorkspaceHeaderProps = {
  code: string;
  name: string;
  status: string;
  healthKey: HealthKey;
  tabs: ProjectSubNavItem[];
  overviewHref: string;
  projectId: string;
  viewAvailability?: ProjectViewAvailability;
  readOnly?: boolean;
  /** Handover notes card (1.13.0), shown above the tab's page. */
  handover?: React.ReactNode;
  children: React.ReactNode;
};

/**
 * One compact identity row for every project tab: code + name + section.
 * Nested PageHeader titles that repeat the tab are suppressed via context.
 */
export function ProjectWorkspaceHeader({
  code,
  name,
  status,
  healthKey,
  tabs,
  overviewHref,
  projectId,
  viewAvailability = {},
  readOnly = false,
  handover,
  children,
}: ProjectWorkspaceHeaderProps) {
  const pathname = usePathname();
  const popout = isGanttPopoutPath(pathname);
  const section = activeProjectSection(pathname, tabs, overviewHref);
  // Live presence (1.13.0): which tab of the project this person is on.
  const presenceView = popout
    ? "Gantt (pop-out)"
    : presenceViewLabel(section, matchProjectView(pathname)?.label ?? null);

  return (
    <ProjectWorkspaceChromeProvider section={section}>
      <div className="flex min-h-full flex-col">
        <div className="border-b">
          <div
            className={cn(
              "mx-auto w-full",
              popout ? "max-w-none" : "max-w-7xl",
              pageShellHeaderPadClass,
              popout && "pb-3"
            )}
          >
            <div className={cn(popout ? "mb-0" : "mb-3 space-y-2")}>
              {popout ? null : (
                <PageBreadcrumbs
                  backHref="/projects"
                  backLabel="Projects"
                  crumbs={[
                    { label: "Projects", href: "/projects" },
                    { label: name },
                  ]}
                />
              )}
              <div
                data-slot="project-workspace-header"
                data-testid="project-workspace-header"
                data-gantt-popout={popout ? "true" : undefined}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1"
              >
                <h1 className="text-foreground flex min-w-0 items-center gap-2.5 text-base font-semibold tracking-tight sm:text-lg">
                  <span
                    data-slot="project-code"
                    className="text-muted-foreground font-mono text-[11px] font-medium sm:text-xs"
                  >
                    {code}
                  </span>
                  <span
                    data-slot="page-header-name"
                    className="min-w-0 truncate"
                  >
                    {name}
                  </span>
                  <span
                    className="text-muted-foreground/40 font-normal"
                    aria-hidden
                  >
                    /
                  </span>
                  <span
                    data-slot="project-section"
                    className="text-muted-foreground shrink-0 font-medium"
                  >
                    {section}
                  </span>
                </h1>
                <div className="flex shrink-0 flex-wrap items-center justify-end gap-x-3 gap-y-1">
                  <ProjectPresence projectId={projectId} view={presenceView} />
                  <p className="text-muted-foreground flex shrink-0 flex-wrap items-center justify-end gap-x-2 gap-y-1 text-sm">
                    <span className="capitalize">
                      {status.replace("_", " ")}
                    </span>
                    <span aria-hidden className="text-muted-foreground/60">
                      ·
                    </span>
                    <HealthBadge health={healthKey} />
                    {readOnly ? (
                      <>
                        <span aria-hidden className="text-muted-foreground/60">
                          ·
                        </span>
                        <span
                          data-testid="project-acl-readonly"
                          title="Viewers cannot edit, comment, or mention on this project"
                          className="shrink-0 text-xs font-medium"
                        >
                          Read only
                        </span>
                      </>
                    ) : null}
                  </p>
                </div>
              </div>
            </div>
            {popout ? null : (
              <>
                <ProjectSubNav items={tabs} overviewHref={overviewHref} />
                <Suspense fallback={null}>
                  <ProjectViewSwitcher
                    projectId={projectId}
                    availability={viewAvailability}
                  />
                </Suspense>
              </>
            )}
          </div>
        </div>
        {handover && !popout ? (
          <div
            data-slot="project-handover"
            className="mx-auto w-full max-w-7xl px-4 pt-4 empty:hidden sm:px-6"
          >
            {handover}
          </div>
        ) : null}
        {/* pm-page-slot: each tab's page fades in as it mounts (globals.css). */}
        <div className="pm-page-slot flex-1">{children}</div>
      </div>
    </ProjectWorkspaceChromeProvider>
  );
}
