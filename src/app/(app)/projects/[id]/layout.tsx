import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import {
  ProjectWorkspaceHeader,
  type ProjectSubNavItem,
} from "@/components/layout/project-workspace-header";
import { kpiHealthToKey } from "@/components/progress-fill";
import { projectKpis } from "@/lib/dashboard/kpis";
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
  const healthKey = kpiHealthToKey(projectKpis(listTasks(id)).health);
  const handover = await loadHandoverSnapshot(session, id);
  const viewAvailability = discoverProjectViewAvailability();

  const overviewHref = `/projects/${id}`;
  // Project secondary nav only — Scale/Extend live under /settings hub.
  const showProcurement = procurementEnabled(project);
  ensureContractLibrary();
  const hasContract = Boolean(getPrimaryContract(id));
  const tabs: ProjectSubNavItem[] = [
    { href: overviewHref, label: "Overview" },
    { href: `/projects/${id}/dashboard`, label: "Dashboard" },
    { href: `/projects/${id}/tasks`, label: "Tasks" },
    { href: `/projects/${id}/schedule`, label: "Schedule" },
    { href: `/projects/${id}/roadmap`, label: "Roadmap" },
    { href: `/projects/${id}/team`, label: "Team" },
    ...(hasContract
      ? [
          { href: `/projects/${id}/contract`, label: "Contract" },
          { href: `/projects/${id}/claims`, label: "Claims" },
          { href: `/projects/${id}/payments`, label: "Payments" },
          { href: `/projects/${id}/taking-over`, label: "Taking-over" },
          { href: `/projects/${id}/disputes`, label: "Disputes" },
        ]
      : []),
    { href: `/projects/${id}/budget`, label: "Budget" },
    { href: `/projects/${id}/cost`, label: "Cost" },
    ...(showProcurement
      ? [{ href: `/projects/${id}/procurement`, label: "Procurement" }]
      : []),
    { href: `/projects/${id}/documents`, label: "Documents" },
    { href: `/projects/${id}/field`, label: "Field" },
    { href: `/projects/${id}/control`, label: "Control" },
    { href: `/projects/${id}/reports`, label: "Reports" },
    { href: `/projects/${id}/settings`, label: "Settings" },
  ];

  return (
    <ProjectAclProvider canWrite={acl.canWrite} teamRole={acl.teamRole}>
      <ProjectWorkspaceHeader
        code={project.code}
        name={project.name}
        status={project.status}
        healthKey={healthKey}
        tabs={tabs}
        overviewHref={overviewHref}
        projectId={id}
        viewAvailability={viewAvailability}
        readOnly={!acl.canWrite}
        handover={
          <>
            {/* What teammates changed since your last visit (1.54.0). */}
            <ProjectChangesCard key={`changes-${id}`} projectId={id} />
            {handover ? (
              <Suspense fallback={null}>
                <HandoverCard key={id} snapshot={handover} />
              </Suspense>
            ) : null}
          </>
        }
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
