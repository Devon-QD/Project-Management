import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { notFound } from "next/navigation";

import { PageHeader } from "@/components/page-header";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { requireSession } from "@/modules/auth/actions";
import { fieldControlBundleAction } from "@/modules/field-control/actions";
import { FieldControlClient } from "@/modules/field-control/field-control-client";
import { getProject } from "@/modules/projects/store";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
};

export default async function FieldControlPage({ params, searchParams }: Props) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "projects.view");
  const { id } = await params;
  const { tab } = await searchParams;
  if (!getProject(id)) notFound();
  const data = await fieldControlBundleAction(id);

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title="Field control"
        description="RFIs, submittals, COs, punch, QA, meetings, automations, markups, trash."
      />
      <FieldControlClient
        projectId={id}
        initial={data}
        initialTab={tab ?? "rfis"}
        role={session.role_name}
      />
    </div>
  );
}
