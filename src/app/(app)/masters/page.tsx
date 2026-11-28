import Link from "next/link";

import { Can } from "@/components/can";
import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { buttonVariants } from "@/components/ui/button";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { roleHasPermission } from "@/lib/permissions/matrix";
import { requireSession } from "@/modules/auth/actions";
import { listMastersAction } from "@/modules/schedule/master-actions";
import { MastersList } from "@/modules/schedule/masters-list";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function MastersPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "schedule.view");
  const rows = await listMastersAction();
  const canManage = roleHasPermission(session.role_name, "schedule.manage");

  return (
    <PageShell>
      <PageHeader
        title="Masters"
        description="Named views of live projects on one Gantt. Tasks stay on each project."
        actions={
          <Can permission="schedule.manage" role={session.role_name}>
            <Link href="/masters/new" className={buttonVariants()}>
              New master
            </Link>
          </Can>
        }
      />
      <MastersList rows={rows} canManage={canManage} />
    </PageShell>
  );
}
