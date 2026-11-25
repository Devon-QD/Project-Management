import { PageHeader } from "@/components/page-header";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireSession } from "@/modules/auth/actions";
import { listCompaniesAction } from "@/modules/directory/actions";
import { wizardMetaAction } from "@/modules/projects/actions";
import { ProjectWizard } from "@/modules/projects/project-wizard";
import { PageShell } from "@/components/page-shell";

export default async function NewProjectPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "projects.create");
  const [meta, companies] = await Promise.all([
    wizardMetaAction(),
    listCompaniesAction("client"),
  ]);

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
      <ProjectWizard templates={meta.templates} fieldDefs={meta.fieldDefs} clients={companies} />
    </PageShell>
  );
}
