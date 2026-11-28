import { notFound } from "next/navigation";

import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireSession } from "@/modules/auth/actions";
import { getMasterFormAction } from "@/modules/schedule/master-actions";
import { MasterForm } from "@/modules/schedule/master-form";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function NewMasterPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "schedule.manage", "/masters");
  const data = await getMasterFormAction();
  if (!data) notFound();

  return (
    <PageShell width="narrow">
      <PageHeader
        title="New master"
        description="Name the programme and pick live projects. No tasks are copied."
        backHref="/masters"
        crumbs={[
          { label: "Masters", href: "/masters" },
          { label: "New" },
        ]}
      />
      <MasterForm projects={data.projects} />
    </PageShell>
  );
}
