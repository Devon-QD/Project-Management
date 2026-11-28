import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { hasPermission } from "@/lib/permissions/check";
import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { notFound } from "next/navigation";

import { requireSession } from "@/modules/auth/actions";
import {
  getProjectTeamAction,
  listOrgUsersForProjectAction,
} from "@/modules/projects/actions";
import { ProjectTeamClient } from "@/modules/projects/project-team-client";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = { params: Promise<{ id: string }> };

export default async function ProjectTeamPage({ params }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "projects.view");
  const { id } = await params;
  const data = await getProjectTeamAction(id);
  if (!data) notFound();
  const users = await listOrgUsersForProjectAction();
  const userById = new Map(users.map((u) => [u.id, u]));
  const members = data.members.map((m) => {
    const org = userById.get(m.user_id);
    return {
      ...m,
      org_role: org?.role_name ?? null,
      email: org?.email ?? null,
    };
  });
  const canEdit = hasPermission(session, "projects.edit", { projectId: id });

  return (
    <PageShell>
      <PageHeader title="Team" />
      <ProjectTeamClient
        projectId={id}
        members={members}
        users={users}
        canEdit={canEdit}
        currentUserId={session.sub}
      />
    </PageShell>
  );
}
