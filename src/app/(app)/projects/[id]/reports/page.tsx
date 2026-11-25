import { notFound } from "next/navigation";

import { PageHeader } from "@/components/page-header";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { listReportsMetaAction } from "@/modules/reports/actions";
import { ReportsClient } from "@/modules/reports/reports-client";
import { getProject } from "@/modules/projects/store";

type Props = { params: Promise<{ id: string }> };

export default async function ProjectReportsPage({ params }: Props) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermission(session, "reports.view");
  const { id } = await params;
  if (!getProject(id)) notFound();
  const meta = await listReportsMetaAction(id);

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title="Reports"
        description="Core reports + Monday 07:00 weekly progress email."
      />
      <ReportsClient
        projectId={id}
        initialSchedules={meta.schedules}
        initialRuns={meta.runs}
        canManage={session.role_name === "Admin" || session.role_name === "Project Manager"}
      />
    </div>
  );
}
