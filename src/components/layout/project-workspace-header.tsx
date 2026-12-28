"use client";

import Link from "next/link";
import { Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { NotebookPen, Pin } from "lucide-react";

import { HealthBadge } from "@/components/health-badge";
import { ProjectWorkspaceChromeProvider } from "@/components/layout/project-workspace-chrome";
import { ProjectPresence } from "@/components/live/project-presence";
import {
  activeProjectSection,
  isGanttPopoutPath,
  type ProjectNavGroup,
} from "@/components/layout/project-section";
import { ProjectSubNav } from "@/components/layout/project-sub-nav";
import { ProjectToolbarSlot } from "@/components/layout/project-toolbar";
import { Button } from "@/components/ui/button";
import type { HealthKey } from "@/lib/design-tokens";
import {
  noteProjectVisit,
  readShortcuts,
  SHORTCUTS_EVENT,
  toggleProjectPin,
} from "@/lib/layout/project-shortcuts";
import { presenceViewLabel } from "@/lib/live/presence-types";
import { statusLabel } from "@/lib/status-label";
import { cn } from "@/lib/utils";
import { ProjectViewSwitcher } from "@/modules/tasks/project-view-switcher";
import {
  isProjectWorkViewPath,
  matchProjectView,
  type ProjectViewAvailability,
} from "@/modules/tasks/project-views";

type ProjectWorkspaceHeaderProps = {
  code: string;
  name: string;
  status: string;
  healthKey: HealthKey;
  groups: readonly ProjectNavGroup[];
  overviewHref: string;
  projectId: string;
  /** Signed-in user, for pins and recent projects. */
  userId: string;
  viewAvailability?: ProjectViewAvailability;
  readOnly?: boolean;
  /** Since your last visit (1.54.0), above every tab when there is news. */
  changes?: React.ReactNode;
  /** Handover notes (1.13.0): open on Overview, behind a button elsewhere. */
  handover?: React.ReactNode;
  handoverOpen?: number;
  children: React.ReactNode;
};

function subscribeShortcuts(onChange: () => void) {
  window.addEventListener(SHORTCUTS_EVENT, onChange);
  return () => window.removeEventListener(SHORTCUTS_EVENT, onChange);
}

function PinButton({ userId, projectId }: { userId: string; projectId: string }) {
  const pinned = useSyncExternalStore(
    subscribeShortcuts,
    () => readShortcuts(userId).pinned.includes(projectId),
    () => false
  );
  const label = pinned ? "Unpin from the sidebar" : "Pin to the sidebar";
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-pressed={pinned}
      aria-label={label}
      title={label}
      data-testid="project-pin"
      className={pinned ? "text-primary" : "text-muted-foreground"}
      onClick={() => toggleProjectPin(userId, projectId)}
    >
      <Pin className={cn("size-4", pinned && "fill-current")} aria-hidden />
    </Button>
  );
}

/**
 * One row for every project page (1.56.0): the name, its health and the tabs.
 * Pages with a second level get one more row: the view switcher plus the
 * page's own controls (<ProjectToolbar>), or the group's pages.
 */
export function ProjectWorkspaceHeader({
  code,
  name,
  status,
  healthKey,
  groups,
  overviewHref,
  projectId,
  userId,
  viewAvailability = {},
  readOnly = false,
  changes,
  handover,
  handoverOpen = 0,
  children,
}: ProjectWorkspaceHeaderProps) {
  const pathname = usePathname();
  const popout = isGanttPopoutPath(pathname);
  const [toolbar, setToolbar] = useState<HTMLElement | null>(null);
  const [showHandover, setShowHandover] = useState(false);
  const onOverview = pathname === overviewHref;
  const workView = isProjectWorkViewPath(pathname);
  const view = matchProjectView(pathname);
  const section = activeProjectSection(
    pathname,
    groups.flatMap((g) => g.items),
    overviewHref
  );
  // Live presence (1.13.0): which tab of the project this person is on.
  const presenceView = popout
    ? "Gantt (pop-out)"
    : presenceViewLabel(workView ? "Plan" : section, view?.label ?? null);

  useEffect(() => {
    noteProjectVisit(userId, projectId);
  }, [userId, projectId]);

  return (
    <ProjectWorkspaceChromeProvider section={section}>
      <div className="flex min-h-full flex-col">
        <div className="bg-card border-b">
          <div
            data-slot="project-workspace-header"
            data-testid="project-workspace-header"
            data-gantt-popout={popout ? "true" : undefined}
            className="flex flex-wrap items-center gap-x-5 px-4 sm:px-6"
          >
            <h1
              className="order-1 flex min-w-0 flex-1 items-center gap-2.5 py-3 text-base font-semibold tracking-tight lg:max-w-[24rem] lg:flex-none"
              title={`${code} · ${name}`}
            >
              <Link
                href={overviewHref}
                data-slot="page-header-name"
                className="min-w-0 truncate hover:underline"
              >
                {name}
              </Link>
              <span className="sr-only">, {section}</span>
              <HealthBadge health={healthKey} className="rounded-md" />
            </h1>
            {popout ? null : (
              <ProjectSubNav groups={groups} overviewHref={overviewHref} />
            )}
            <div className="order-2 ml-auto flex shrink-0 items-center gap-1 lg:order-3 lg:gap-1.5">
              {status !== "active" ? (
                <span className="text-muted-foreground text-sm">{statusLabel(status)}</span>
              ) : null}
              {readOnly ? (
                <span
                  data-testid="project-acl-readonly"
                  title="Viewers cannot edit, comment, or mention on this project"
                  className="text-muted-foreground text-xs font-medium"
                >
                  Read only
                </span>
              ) : null}
              <ProjectPresence projectId={projectId} view={presenceView} />
              {handover && !onOverview && !popout ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-pressed={showHandover}
                  data-testid="handover-open"
                  className={showHandover ? "bg-muted" : "text-muted-foreground"}
                  onClick={() => setShowHandover((v) => !v)}
                >
                  <NotebookPen className="size-4" aria-hidden />
                  <span className="max-lg:sr-only">Handover</span>
                  {handoverOpen ? (
                    <span className="text-health-at-risk font-semibold tabular-nums">
                      {handoverOpen}
                    </span>
                  ) : null}
                </Button>
              ) : null}
              {popout ? null : <PinButton userId={userId} projectId={projectId} />}
            </div>
          </div>
          {workView && !popout ? (
            <div
              className="flex min-h-[3.25rem] flex-wrap items-center gap-2 border-t px-4 py-2 sm:px-6"
              data-testid="project-toolbar"
            >
              <Suspense fallback={null}>
                <ProjectViewSwitcher projectId={projectId} availability={viewAvailability} />
              </Suspense>
              {/* display: contents, so page controls sit in this flex row. */}
              <div ref={setToolbar} className="contents" />
            </div>
          ) : null}
        </div>
        {popout ? null : (
          <div className="mx-auto flex w-full max-w-[100rem] flex-col gap-3 px-4 pt-4 empty:hidden sm:px-6">
            {changes}
            {handover && (onOverview || showHandover) ? (
              <div data-slot="project-handover" className="empty:hidden">
                {handover}
              </div>
            ) : null}
          </div>
        )}
        <ProjectToolbarSlot.Provider value={workView && !popout ? toolbar : undefined}>
          {/* pm-page-slot: each tab's page fades in as it mounts (globals.css). */}
          <div className="pm-page-slot flex-1">{children}</div>
        </ProjectToolbarSlot.Provider>
      </div>
    </ProjectWorkspaceChromeProvider>
  );
}
