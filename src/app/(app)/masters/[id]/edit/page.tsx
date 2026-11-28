import { notFound } from "next/navigation";

import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireSession } from "@/modules/auth/actions";
import { getMasterFormAction } from "@/modules/schedule/master-actions";
import { MasterForm } from "@/modules/schedule/master-form";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type Props = { params: Promise<{ id: string }> };

export default async function EditMasterPage({ params }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "schedule.manage", "/masters");
  const { id } = await params;
  const data = await getMasterFormAction(id);
  if (!data?.master) notFound();

  return (
    <PageShell width="narrow">
      <PageHeader
        title="Edit master"
        description="Change the name or membership. Tasks on member projects are not copied or deleted."
        backHref={`/masters/${id}`}
        crumbs={[
          { label: "Masters", href: "/masters" },
          { label: data.master.name, href: `/masters/${id}` },
          { label: "Edit" },
        ]}
      />
      <MasterForm
        masterId={data.master.id}
        initialName={data.master.name}
        initialDescription={data.master.description}
        initialMembers={data.members}
        projects={data.projects}
      />
    </PageShell>
  );
}
