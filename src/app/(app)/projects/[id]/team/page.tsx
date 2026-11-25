import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { notFound } from "next/navigation";

import { Can } from "@/components/can";
import { requireSession } from "@/modules/auth/actions";
import {
  getProjectWorkspaceAction,
  listOrgUsersForProjectAction,
} from "@/modules/projects/actions";
import { AddMemberForm } from "@/modules/projects/add-member-form";

type Props = { params: Promise<{ id: string }> };

export default async function ProjectTeamPage({ params }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "projects.view");
  const { id } = await params;
  const data = await getProjectWorkspaceAction(id);
  if (!data) notFound();
  const users = await listOrgUsersForProjectAction();

  return (
    <div className="flex flex-col gap-6 p-6">
      <h2 className="text-lg font-semibold">Team</h2>
      <ul className="space-y-2 text-sm">
        {data.members.map((m) => (
          <li key={m.id} className="border-b py-2">
            <span className="font-medium">{m.user_name}</span>
            <span className="text-muted-foreground"> · {m.project_role}</span>
          </li>
        ))}
      </ul>
      <Can permission="projects.edit" role={session.role_name}>
        <AddMemberForm projectId={id} users={users} />
      </Can>
    </div>
  );
}
