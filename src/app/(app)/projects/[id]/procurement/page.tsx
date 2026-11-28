import { notFound } from "next/navigation";

import { requireProjectOrNotFound } from "@/lib/live/resolve-project";

import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { canWriteProject } from "@/lib/permissions/project-acl";
import { roleHasPermission } from "@/lib/permissions/matrix";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireSession } from "@/modules/auth/actions";
import {
  getProjectProcurementMetaAction,
  listProjectPackagesAction,
} from "@/modules/procurement/packages/actions";
import { HubArchiveButton } from "@/modules/procurement/hub-archive-button";
import { ProjectProcurementClient } from "@/modules/procurement/packages/project-procurement-client";
import { listPOs } from "@/modules/procurement/store";
import { isOpenPurchaseOrder } from "@/modules/projects/complete";
import { procurementEnabled } from "@/modules/projects/procurement-module";
import { procurementOnSchedule } from "@/modules/projects/store";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

function todayInTrinidad() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Port_of_Spain",
  }).format(new Date());
}

type Props = { params: Promise<{ id: string }> };

export default async function ProjectProcurementPage({ params }: Props) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "procurement.view");
  const { id } = await params;
  const project = await requireProjectOrNotFound(id);
  if (!procurementEnabled(project)) notFound();

  const canWrite =
    canWriteProject(session, id) &&
    roleHasPermission(session.role_name, "procurement.create");
  const canArchive =
    canWriteProject(session, id) &&
    roleHasPermission(session.role_name, "projects.edit");
  const hubArchived = Boolean(project.procurement_hub_archived_at);
  const openCloseOutPos =
    project.status === "completed"
      ? listPOs({ project_id: id }).filter(isOpenPurchaseOrder)
      : [];

  const [packages, meta] = await Promise.all([
    listProjectPackagesAction(id),
    getProjectProcurementMetaAction(id),
  ]);

  return (
    <PageShell>
      <PageHeader
        title="Procurement"
        description={`Packages for ${project.code} with TURHCL A–H phase tracker. Plans use inclusive calendar days from the package start date. Org /procurement stays the rollup.`}
      />
      {openCloseOutPos.length > 0 ? (
        <div
          className="panel-float panel-dense"
          data-testid="closeout-pos-banner"
        >
          <p className="text-sm">
            {openCloseOutPos.length} open purchase order
            {openCloseOutPos.length === 1 ? "" : "s"} remain as close-out.
            Status is unchanged.
          </p>
        </div>
      ) : null}
      {hubArchived ? (
        <div
          className="panel-float panel-dense flex flex-wrap items-center justify-between gap-3"
          data-testid="hub-archived-banner"
        >
          <p className="text-sm">
            Hidden from the org procurement hub. Packages on this project were
            kept.
          </p>
          {canArchive ? (
            <HubArchiveButton
              projectId={id}
              projectName={project.name}
              archived
            />
          ) : null}
        </div>
      ) : null}
      <ProjectProcurementClient
        projectId={id}
        initialPackages={packages}
        meta={meta ?? { tasks: [], costCodes: [] }}
        today={todayInTrinidad()}
        canCreate={canWrite}
        canEdit={canWrite}
        procurementOnSchedule={procurementOnSchedule(project)}
      />
    </PageShell>
  );
}
