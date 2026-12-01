import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireProjectOrNotFound } from "@/lib/live/resolve-project";

import { PageShell } from "@/components/page-shell";
import { hasPermission } from "@/lib/permissions/check";
import { canWriteProject } from "@/lib/permissions/project-acl";
import { roleHasPermission } from "@/lib/permissions/matrix";
import { tzDateIso } from "@/lib/schedule/progress";
import { requireSession } from "@/modules/auth/actions";
import { listProjectPackagesAction } from "@/modules/procurement/packages/actions";
import { PROCUREMENT_PHASES } from "@/modules/procurement/packages/phases";
import { procurementEnabled } from "@/modules/projects/procurement-module";
import { procurementOnSchedule } from "@/modules/projects/store";
import { getGanttAction } from "@/modules/schedule/actions";
import { scheduleImportStateAction } from "@/modules/schedule/import/actions";
import { ScheduleImportBar } from "@/modules/schedule/import/wizard";
import { ImportHistory } from "@/modules/schedule/import/import-history";
import { listImportBatches } from "@/modules/schedule/import/store";
import { contractMilestones } from "@/modules/contracts/gantt-milestones";
import { getPrimaryContract } from "@/modules/contracts/store";
import { packagePhases } from "@/modules/schedule/gantt-model";
import {
  GanttDockHide,
  GanttView,
  type GanttPackage,
} from "@/modules/schedule/gantt-view";
import type { GanttZoom } from "@/modules/schedule/gantt-model";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ zoom?: string }>;
};

function parseZoom(raw: string | undefined): GanttZoom | undefined {
  if (raw === "day" || raw === "week" || raw === "month" || raw === "quarter") {
    return raw;
  }
  return undefined;
}

export default async function ProjectSchedulePage({
  params,
  searchParams,
}: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "schedule.view");
  const { id } = await params;
  const { zoom: zoomParam } = await searchParams;
  const initialZoom = parseZoom(zoomParam);
  const project = await requireProjectOrNotFound(id);
  const data = await getGanttAction(id);
  const importState = await scheduleImportStateAction(id);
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

  return (
    <PageShell width="wide" rhythm="dense">
      <GanttDockHide>
        <div className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">Schedule · Gantt</h2>
          <p className="text-muted-foreground text-sm">
            Tasks, subtasks and procurement phases A–H on one timeline.
            Dependencies drive CPM (critical path ★). Hover a bar for details,
            click to open the task
            {canWriteProject(session, id) &&
            roleHasPermission(session.role_name, "tasks.edit", {
              scopeNeeded: "project",
            })
              ? ", drag a bar to move it (duration kept) or drag its left / right end to change only the start or finish — each asks for a reason. Grey underline = baseline; red +Nd = slip."
              : "."}
          </p>
        </div>
        <ScheduleImportBar
          projectId={id}
          canImport={
            canWriteProject(session, id) &&
            hasPermission(session, "schedule.import", { projectId: id })
          }
          canExport={hasPermission(session, "schedule.export", {
            projectId: id,
          })}
          canManage={
            canWriteProject(session, id) &&
            hasPermission(session, "schedule.manage", { projectId: id })
          }
          initialLast={importState.lastImport}
          initialCalendars={importState.calendars}
          initialResources={importState.resources}
        />
        <ImportHistory projectId={id} count={listImportBatches(id).length} />
      </GanttDockHide>
      <GanttView
        key={importState.lastImport?.id ?? "gantt"}
        projectId={id}
        initialTasks={data.tasks}
        initialCpm={data.cpm}
        initialBaselines={data.baselines}
        contractMilestones={milestones}
        canEdit={
          canWriteProject(session, id) &&
          roleHasPermission(session.role_name, "tasks.edit", {
            scopeNeeded: "project",
          })
        }
        role={session.role_name}
        actorId={session.sub}
        today={tzDateIso()}
        packages={packages}
        workCalendar={data.workCalendar}
        initialZoom={initialZoom}
        initialOverallocation={data.overallocation}
      />
    </PageShell>
  );
}
