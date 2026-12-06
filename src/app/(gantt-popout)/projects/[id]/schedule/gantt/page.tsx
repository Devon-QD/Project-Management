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
import { projectWorkCalendar } from "@/modules/schedule/import/store";
import { contractMilestones } from "@/modules/contracts/gantt-milestones";
import { getPrimaryContract } from "@/modules/contracts/store";
import { packagePhases } from "@/modules/schedule/gantt-model";
import { ProjectAclProvider } from "@/modules/projects/project-acl-context";
import { GanttView, type GanttPackage } from "@/modules/schedule/gantt-view";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ from?: string | string[] }>;
};

/**
 * Second-monitor Gantt: chart only, no AppShell / project chrome.
 *
 * Opened from the schedule page (`?from=main`, 1.25) it does not schedule
 * the project again: it renders empty and takes the schedule the open page
 * already holds over the window channel (gantt-sync.ts), fetching for
 * itself only if no schedule window answers. Opened on its own (a bookmark,
 * a reload after the schedule page closed) it fetches as before.
 */
export default async function ProjectGanttPopoutPage({ params, searchParams }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "schedule.view");
  const { id } = await params;
  const project = await requireProjectOrNotFound(id, session);
  const fromMain = (await searchParams).from === "main";
  // The chart has no table: custom field values are never worked out here.
  const data = fromMain ? null : await getGanttAction(id, { fields: false });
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
      initialTasks={data?.tasks ?? []}
      initialCpm={data?.cpm ?? []}
      initialContractDeadlines={data?.contractDeadlines ?? {}}
      initialBaselines={data?.baselines ?? []}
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
      workCalendar={data ? data.workCalendar : projectWorkCalendar(id)}
      initialOverallocation={data?.overallocation}
      initialAtRiskReasons={data?.atRiskReasons}
      initialSegments={data?.segments ?? {}}
      initialFields={data?.fields ?? null}
      initialLinkWarnings={data?.linkWarnings ?? {}}
      initialDefaultScheduleMode={data?.defaultScheduleMode ?? null}
      partDay={data ? data.partDay : project.part_day_scheduling === true}
      statusDate={project.status_date ?? null}
      awaitSnapshot={fromMain}
    />
    </ProjectAclProvider>
  );
}
