import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { hasPermission } from "@/lib/permissions/check";
import {
  canWriteProject,
  filterVisibleProjects,
} from "@/lib/permissions/project-acl";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireSession } from "@/modules/auth/actions";
import { ImportExportCentreClient } from "@/modules/schedule/import/centre-client";
import { mppSidecarStatus } from "@/modules/schedule/import/mpp-sidecar";
import {
  canScheduleExport,
  canScheduleImport,
} from "@/modules/schedule/pmtu/permissions";
import { listRecentImportBatches } from "@/modules/schedule/import/store";
import { getProject, listProjects } from "@/modules/projects/store";

export const dynamic = "force-dynamic";

export default async function ImportExportCentrePage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "schedule.view", "/settings");

  const canImport = canScheduleImport(session);
  const canExport = canScheduleExport(session);

  const visible = filterVisibleProjects(
    session,
    listProjects().filter((p) => p.org_id === session.org_id)
  );
  const projects = visible.map((p) => ({
    id: p.id,
    name: p.name,
    code: p.code,
  }));
  const importableProjectIds = visible
    .filter(
      (p) =>
        canWriteProject(session, p.id) &&
        canScheduleImport(session, { projectId: p.id })
    )
    .map((p) => p.id);
  const exportableProjectIds = visible
    .filter((p) => canScheduleExport(session, { projectId: p.id }))
    .map((p) => p.id);
  const manageableProjectIds = visible
    .filter(
      (p) =>
        canWriteProject(session, p.id) &&
        hasPermission(session, "schedule.manage", { projectId: p.id })
    )
    .map((p) => p.id);

  const projectIds = projects.map((p) => p.id);
  const batches = listRecentImportBatches({
    orgId: session.org_id,
    projectIds,
    limit: 25,
  });

  const history = batches.map((b) => {
    const project = getProject(b.project_id);
    const label = project
      ? project.code
        ? `${project.code} · ${project.name}`
        : project.name
      : b.project_id;
    return {
      id: b.id,
      project_id: b.project_id,
      project_label: label,
      filename: b.filename,
      format: b.format,
      mode: b.mode ?? null,
      created_at: b.created_at,
      created_by_name: b.created_by_name,
      created_count: b.task_ids.length,
      undone: Boolean(b.undone_at),
      project_alive: Boolean(project),
    };
  });

  const sidecar = mppSidecarStatus();

  return (
    <PageShell>
      <PageHeader
        title="Import / Export Centre"
        description="Universal schedule interchange — reuses the Project Schedule wizard (MSPDI, MPP, CSV/Excel, P6). No second parser."
        backHref="/settings"
        backLabel="Settings"
        crumbs={[
          { href: "/settings", label: "Settings" },
          { label: "Import / Export" },
        ]}
      />
      <ImportExportCentreClient
        projects={projects}
        importableProjectIds={importableProjectIds}
        exportableProjectIds={exportableProjectIds}
        manageableProjectIds={manageableProjectIds}
        history={history}
        canImport={canImport}
        canExport={canExport}
        mppReady={sidecar.ready}
        mppDetail={
          sidecar.ready
            ? "ready"
            : [sidecar.javaDetail, sidecar.jarOk ? null : "jar missing"]
                .filter(Boolean)
                .join(" · ")
        }
      />
    </PageShell>
  );
}
