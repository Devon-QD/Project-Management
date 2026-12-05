import { PageHeader } from "@/components/page-header";
import { hasPermission } from "@/lib/permissions/check";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireSession } from "@/modules/auth/actions";
import { listCompaniesAction } from "@/modules/directory/actions";
import { wizardMetaAction } from "@/modules/projects/actions";
import { ProjectWizard } from "@/modules/projects/project-wizard";
import { NewProjectImport } from "@/modules/schedule/import/wizard";
import { PageShell } from "@/components/page-shell";

export default async function NewProjectPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "projects.create");
  const [meta, companies] = await Promise.all([
    wizardMetaAction(),
    listCompaniesAction("client"),
  ]);
  const canImport = hasPermission(session, "schedule.import");

  return (
    <PageShell width="narrow">
      <PageHeader
        title="New project"
        description="Pick a template or Custom / blank, set dates and fields."
        backHref="/projects"
        crumbs={[
          { label: "Projects", href: "/projects" },
          { label: "New" },
        ]}
      />
      {canImport ? (
        <div className="border p-4">
          <h2 className="text-lg font-semibold">Import a programme</h2>
          <p className="text-muted-foreground mb-3 text-sm">
            Optional. Pick an MS Project XML / .mpp / .mpx (or CSV / Excel / P6 XER)
            to create this project from a schedule. Same engine as Project → Schedule.
          </p>
          <NewProjectImport canImport={canImport} />
        </div>
      ) : null}
      <ProjectWizard templates={meta.templates} fieldDefs={meta.fieldDefs} clients={companies} />
    </PageShell>
  );
}
