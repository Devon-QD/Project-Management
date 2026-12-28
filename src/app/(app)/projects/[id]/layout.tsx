import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import type { ProjectNavGroup } from "@/components/layout/project-section";
import { ProjectWorkspaceHeader } from "@/components/layout/project-workspace-header";
import { kpiHealthToKey } from "@/components/progress-fill";
import { projectKpis } from "@/lib/dashboard/kpis";
import { baselineDatesFor } from "@/modules/schedule/baselines";
import { hasPermission } from "@/lib/permissions/check";
import { projectAcl } from "@/lib/permissions/project-acl";
import { requireSession } from "@/modules/auth/actions";
import { getProjectWorkspaceAction } from "@/modules/projects/actions";
import { ProjectAclProvider } from "@/modules/projects/project-acl-context";
import { getPrimaryContract } from "@/modules/contracts/store";
import { HandoverCard } from "@/modules/handover/handover-card";
import { ProjectChangesCard } from "@/modules/notifications/project-changes-card";
import { loadHandoverSnapshot } from "@/modules/handover/server";
import { ensureContractLibrary } from "@/modules/contracts/library";
import { procurementEnabled } from "@/modules/projects/procurement-module";
import { discoverProjectViewAvailability } from "@/modules/tasks/project-view-routes";
import { listTasks } from "@/modules/tasks/store";
import { ProjectNotesDock } from "@/modules/notes/notes-dock";

export const dynamic = "force-dynamic";
export const dynamicParams = true;
export const revalidate = 0;
export const fetchCache = "force-no-store";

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
  const acl = projectAcl(session, id);
  if (!acl.visible) notFound();
  const tasks = listTasks(id);
  const healthKey = kpiHealthToKey(projectKpis(tasks, baselineDatesFor(tasks)).health);
  const handover = await loadHandoverSnapshot(session, id);
  const viewAvailability = discoverProjectViewAvailability();

  const overviewHref = `/projects/${id}`;
  // Project secondary nav only — Scale/Extend live under /settings hub.
  const showProcurement = procurementEnabled(project);
  ensureContractLibrary();
  const hasContract = Boolean(getPrimaryContract(id));
  const page = (path: string, label: string) => ({
    href: `${overviewHref}/${path}`,
    label,
  });
  const groups: ProjectNavGroup[] = [
    { label: "Overview", items: [{ href: overviewHref, label: "Overview" }] },
    {
      // One set of tasks, seen as a table, board, Gantt… (the view switcher).
      label: "Plan",
      items: [page("tasks", "Tasks")],
      also: [
        `${overviewHref}/schedule`,
        `${overviewHref}/roadmap`,
        `${overviewHref}/insights`,
      ],
    },
    {
      label: "Site",
      items: [
        page("field", "Field"),
        page("control", "Control"),
        page("documents", "Documents"),
      ],
    },
    {
      label: "Money",
      items: [
        page("budget", "Budget"),
        page("cost", "Cost"),
        ...(showProcurement ? [page("procurement", "Procurement")] : []),
      ],
    },
    ...(hasContract
      ? [
          {
            label: "Contract",
            items: [
              page("contract", "Contract"),
              page("claims", "Claims"),
              page("payments", "Payments"),
              page("taking-over", "Taking-over"),
              page("disputes", "Disputes"),
            ],
          },
        ]
      : []),
    { label: "Reports", items: [page("reports", "Reports")] },
    {
      label: "Setup",
      items: [page("settings", "Settings"), page("team", "Team")],
    },
  ];

  return (
    <ProjectAclProvider canWrite={acl.canWrite} teamRole={acl.teamRole}>
      <ProjectWorkspaceHeader
        code={project.code}
        name={project.name}
        status={project.status}
        healthKey={healthKey}
        groups={groups}
        overviewHref={overviewHref}
        projectId={id}
        userId={session.sub}
        viewAvailability={viewAvailability}
        readOnly={!acl.canWrite}
        // What teammates changed since your last visit (1.54.0).
        changes={<ProjectChangesCard key={`changes-${id}`} projectId={id} />}
        handover={
          handover ? (
            <Suspense fallback={null}>
              <HandoverCard key={id} snapshot={handover} />
            </Suspense>
          ) : null
        }
        handoverOpen={handover?.notes.filter((n) => n.state === "open").length ?? 0}
      >
        {/* Meeting notes pane beside Schedule, Tasks and Documents (1.14.0). */}
        <ProjectNotesDock
          projectId={id}
          enabled={hasPermission(session, "meetings.view", { projectId: id })}
        >
          {children}
        </ProjectNotesDock>
      </ProjectWorkspaceHeader>
    </ProjectAclProvider>
  );
}
