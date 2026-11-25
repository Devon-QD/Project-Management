import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { notFound } from "next/navigation";

import { PageHeader } from "@/components/page-header";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { requireSession } from "@/modules/auth/actions";
import { listDailyLogsAction } from "@/modules/field/actions";
import { DailyLogsClient } from "@/modules/field/daily-logs-client";
import { getProject } from "@/modules/projects/store";

type Props = { params: Promise<{ id: string }> };

export default async function DailyLogsPage({ params }: Props) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "field.view");
  const { id } = await params;
  if (!getProject(id)) notFound();
  const logs = await listDailyLogsAction(id);

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title="Daily logs"
        description="Copy from yesterday · weather · workforce."
      />
      <DailyLogsClient
        projectId={id}
        initial={logs}
        canEdit={session.role_name !== "Viewer"}
      />
    </div>
  );
}
