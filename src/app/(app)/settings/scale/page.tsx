import { hasPermission } from "@/lib/permissions/check";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { requireSession } from "@/modules/auth/actions";
import { scaleBundleAction } from "@/modules/scale/actions";
import { ScaleClient } from "@/modules/scale/scale-client";
import { listCompanies } from "@/modules/directory/store";
import { filterVisibleProjects } from "@/lib/permissions/project-acl";
import { listProjects } from "@/modules/projects/store";

type Props = { searchParams: Promise<{ project?: string }> };

export default async function ScaleSettingsPage({ searchParams }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "projects.view", "/settings");
  const { project } = await searchParams;
  const data = await scaleBundleAction(project);
  const projects = filterVisibleProjects(
    session,
    listProjects().filter((p) => p.org_id === session.org_id)
  ).map((p) => ({ id: p.id, name: p.name, code: p.code }));
  const companies = listCompanies()
    .filter((c) => c.org_id === session.org_id)
    .map((c) => ({ id: c.id, name: c.name }));
  const canImport = hasPermission(session, "schedule.import", {
    projectId: data.projectId || undefined,
  });

  return (
    <PageShell>
      <PageHeader
        title="Data and records"
        description="Schedule import, subcontractor documents, safety incidents, payment applications and the API."
        backHref="/settings"
      />
      <ScaleClient
        key={data.projectId}
        initial={data}
        role={session.role_name}
        projects={projects}
        companies={companies}
        canImport={canImport}
      />
    </PageShell>
  );
}
