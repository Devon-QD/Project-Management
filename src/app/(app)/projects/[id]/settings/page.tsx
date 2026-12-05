import { notFound } from "next/navigation";

import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { densePadClass, floatSurfaceClass } from "@/components/ui/card";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { canWriteProject } from "@/lib/permissions/project-acl";
import { roleHasPermission } from "@/lib/permissions/matrix";
import { cn } from "@/lib/utils";
import { requireSession } from "@/modules/auth/actions";
import { getProjectSettingsAction } from "@/modules/projects/actions";
import { canDeleteProject } from "@/modules/projects/can-delete";
import { FidicCloseOutPreview } from "@/modules/contracts/fidic-closeout-preview";
import { IncompleteTasksList } from "@/modules/projects/complete-incomplete-list";
import { CompleteProjectButton } from "@/modules/projects/complete-project-button";
import { CompletionSnapshotCard } from "@/modules/projects/completion-snapshot-card";
import { DeleteProjectButton } from "@/modules/projects/delete-project-button";
import { ProjectSettingsForm } from "@/modules/projects/project-settings-form";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type Props = { params: Promise<{ id: string }> };

export default async function ProjectSettingsPage({ params }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "projects.view");
  const { id } = await params;
  const data = await getProjectSettingsAction(id);
  if (!data) notFound();

  const canEdit =
    canWriteProject(session, id) &&
    roleHasPermission(session.role_name, "projects.edit");
  const canGenerate = roleHasPermission(session.role_name, "reports.view");
  const canDelete = canDeleteProject(session, data.project);
  const completed = data.project.status === "completed";

  return (
    <PageShell>
      <PageHeader
        title="Project settings"
        description={`Modules and integrations for ${data.project.code}.`}
      />
      <ProjectSettingsForm
        projectId={id}
        procurementEnabled={data.procurementEnabled}
        procurementOnSchedule={data.procurementOnSchedule}
        footprint={data.footprint}
        canEdit={canEdit}
        autoWbsNumbering={data.autoWbsNumbering}
        defaultScheduleMode={data.project.default_schedule_mode === "auto" ? "auto" : "manual"}
        canManageSchedule={
          canWriteProject(session, id) &&
          roleHasPermission(session.role_name, "schedule.manage", { scopeNeeded: "project" })
        }
        partDayScheduling={data.project.part_day_scheduling === true}
        siteAddress={data.project.site_address ?? null}
        siteLat={data.project.site_lat ?? null}
        siteLng={data.project.site_lng ?? null}
      />
      {completed && data.project.completion_snapshot ? (
        <CompletionSnapshotCard
          snapshot={data.project.completion_snapshot}
          projectId={id}
        />
      ) : canEdit ? (
        <section
          className={cn(floatSurfaceClass, densePadClass, "max-w-2xl space-y-3")}
          data-testid="project-complete-zone"
        >
          <h3 className="text-sm font-semibold">Mark project complete</h3>
          <p className="text-muted-foreground text-xs">
            Sets status to completed and drops this project from Active
            projects and My Work. It stays openable. FIDIC time-bar dates
            lock. Open purchase orders stay as close-out. Photos and documents
            are not deleted. Masters keep this project greyed.             All live tasks
            must already be complete — this does not mark them done. On a FIDIC
            job that gate also issues Taking-Over, starts DNP, and drafts
            retention / final account from certified amounts already held.
          </p>
          {data.incompleteTasks.length ? (
            <IncompleteTasksList
              projectId={id}
              tasks={data.incompleteTasks}
            />
          ) : null}
          <FidicCloseOutPreview preview={data.fidic} />
          <CompleteProjectButton
            projectId={id}
            projectName={data.project.name}
            projectCode={data.project.code}
            projectStart={data.project.start_date}
            canGenerate={canGenerate}
            incompleteTasks={data.incompleteTasks}
            fidic={data.fidic}
          />
        </section>
      ) : null}
      {canDelete ? (
        <section
          className={cn(
            floatSurfaceClass,
            densePadClass,
            "border-destructive/40 max-w-2xl space-y-3"
          )}
          data-testid="project-danger-zone"
        >
          <h3 className="text-sm font-semibold">Delete project</h3>
          <p className="text-muted-foreground text-xs">
            Remove this project from the portfolio and project list. This cannot
            be undone from the UI.
          </p>
          <DeleteProjectButton
            projectId={id}
            projectName={data.project.name}
            redirectTo="/projects"
            label="Delete project"
          />
        </section>
      ) : null}
    </PageShell>
  );
}
