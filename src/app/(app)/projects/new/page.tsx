import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { listCompaniesAction } from "@/modules/directory/actions";
import { wizardMetaAction } from "@/modules/projects/actions";
import { ProjectWizard } from "@/modules/projects/project-wizard";

export default async function NewProjectPage() {
  const session = await requireSession();
  await requirePermission(session, "projects.create");
  const [meta, companies] = await Promise.all([
    wizardMetaAction(),
    listCompaniesAction("client"),
  ]);

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title="New project"
        description="Pick a template, set dates and custom fields."
      />
      <ProjectWizard templates={meta.templates} fieldDefs={meta.fieldDefs} clients={companies} />
    </div>
  );
}
