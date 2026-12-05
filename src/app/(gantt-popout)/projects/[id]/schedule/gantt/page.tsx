import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireProjectOrNotFound } from "@/lib/live/resolve-project";
import { ProjectPresenceBeacon } from "@/components/live/project-presence";

import { canWriteProject } from "@/lib/permissions/project-acl";
import { roleHasPermission } from "@/lib/permissions/matrix";
import { tzDateIso } from "@/lib/schedule/progress";
import { requireSession } from "@/modules/auth/actions";
import { listProjectPackagesAction } from "@/modules/procurement/packages/actions";
import { PROCUREMENT_PHASES } from "@/modules/procurement/packages/phases";
import { procurementEnabled } from "@/modules/projects/procurement-module";
import { procurementOnSchedule } from "@/modules/projects/store";
import { getGanttAction } from "@/modules/schedule/actions";
import { contractMilestones } from "@/modules/contracts/gantt-milestones";
import { getPrimaryContract } from "@/modules/contracts/store";
import { packagePhases } from "@/modules/schedule/gantt-model";
import { ProjectAclProvider } from "@/modules/projects/project-acl-context";
import { GanttView, type GanttPackage } from "@/modules/schedule/gantt-view";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = { params: Promise<{ id: string }> };

/** Second-monitor Gantt: chart only, no AppShell / project chrome. */
export default async function ProjectGanttPopoutPage({ params }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "schedule.view");
  const { id } = await params;
  const project = await requireProjectOrNotFound(id, session);
  const data = await getGanttAction(id);
  const showProcurement =
    procurementEnabled(project) &&
    procurementOnSchedule(project) &&
    roleHasPermission(session.role_name, "procurement.view");

  const contract = getPrimaryContract(id);
  const milestones = contractMilestones(contract);

  const packages: GanttPackage[] = showProcurement
    ? (await listProjectPackagesAction(id))
        .filter((p) => p.status !== "cancelled")
        .map((p) => ({
          id: p.id,
          title: p.title,
          method: p.method,
          status: p.status,
          task_id: p.task_id,
          phases: packagePhases(p.steps, PROCUREMENT_PHASES),
        }))
    : [];

  const write = canWriteProject(session, id);
  return (
    <ProjectAclProvider canWrite={write} teamRole={null}>
    <ProjectPresenceBeacon projectId={id} view="Gantt (pop-out)" />
    <GanttView
      variant="popout"
      projectId={id}
      initialTasks={data.tasks}
      initialCpm={data.cpm}
      initialContractDeadlines={data.contractDeadlines}
      initialBaselines={data.baselines}
      contractMilestones={milestones}
      canEdit={
        write &&
        roleHasPermission(session.role_name, "tasks.edit", {
          scopeNeeded: "project",
        })
      }
      role={session.role_name}
      actorId={session.sub}
      today={tzDateIso()}
      packages={packages}
      workCalendar={data.workCalendar}
      initialOverallocation={data.overallocation}
      initialAtRiskReasons={data.atRiskReasons}
      initialSegments={data.segments}
      initialFields={data.fields}
      initialLinkWarnings={data.linkWarnings}
      initialDefaultScheduleMode={data.defaultScheduleMode}
      partDay={data.partDay}
    />
    </ProjectAclProvider>
  );
}
