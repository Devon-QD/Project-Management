import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { requireSession } from "@/modules/auth/actions";
import { extendBundleAction } from "@/modules/extend/actions";
import { ExtendClient } from "@/modules/extend/extend-client";
import { filterVisibleProjects } from "@/lib/permissions/project-acl";
import { listProjects } from "@/modules/projects/store";

type Props = { searchParams: Promise<{ project?: string; tab?: string }> };

export default async function ExtendSettingsPage({ searchParams }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "projects.view", "/settings");
  const { project } = await searchParams;
  const data = await extendBundleAction(project);
  const projects = filterVisibleProjects(
    session,
    listProjects().filter((p) => p.org_id === session.org_id)
  ).map((p) => ({ id: p.id, name: p.name, code: p.code }));

  return (
    <PageShell>
      <PageHeader
        title="Extend"
        description="Portals, WhatsApp/SMS/Teams/Slack stubs, BI views, AI summaries, native-app decision."
      />
      <ExtendClient key={data.projectId} initial={data} role={session.role_name} projects={projects} />
    </PageShell>
  );
}
