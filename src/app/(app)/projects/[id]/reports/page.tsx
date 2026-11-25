import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { notFound } from "next/navigation";

import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { hasPermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { listReportsMetaAction } from "@/modules/reports/actions";
import { ReportsClient } from "@/modules/reports/reports-client";
import { getProject } from "@/modules/projects/store";

type Props = { params: Promise<{ id: string }> };

export default async function ProjectReportsPage({ params }: Props) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "reports.view");
  const { id } = await params;
  if (!getProject(id)) notFound();
  const meta = await listReportsMetaAction(id);

  return (
    <PageShell>
      <PageHeader
        title="Reports"
        description="Core reports + Monday 07:00 weekly progress email."
      />
      <ReportsClient
        projectId={id}
        initialSchedules={meta.schedules}
        initialRuns={meta.runs}
        canManage={hasPermission(session, "reports.manage")}
      />
    </PageShell>
  );
}
