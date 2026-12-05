import Link from "next/link";
import { notFound } from "next/navigation";

import { HealthBadge } from "@/components/health-badge";
import { PageBreadcrumbs } from "@/components/page-breadcrumbs";
import { PageShell } from "@/components/page-shell";
import { kpiHealthToKey } from "@/components/progress-fill";
import { buttonVariants } from "@/components/ui/button";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { roleHasPermission } from "@/lib/permissions/matrix";
import { requireSession } from "@/modules/auth/actions";
import { getMasterGanttAction } from "@/modules/schedule/master-actions";
import { GanttDockHide, GanttView } from "@/modules/schedule/gantt-view";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type Props = { params: Promise<{ id: string }> };

export default async function MasterGanttPage({ params }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "schedule.view", "/masters");
  const { id } = await params;
  const data = await getMasterGanttAction(id);
  if (!data) notFound();
  const canManage = roleHasPermission(session.role_name, "schedule.manage");
  const healthKey = kpiHealthToKey(data.health);

  return (
    <PageShell width="wide" rhythm="dense">
      <PageBreadcrumbs
        backHref="/masters"
        backLabel="Masters"
        crumbs={[
          { label: "Masters", href: "/masters" },
          { label: data.master.name },
        ]}
      />
      <div
        data-slot="master-workspace-header"
        data-testid="master-workspace-header"
        className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1"
      >
        <h1 className="text-foreground flex min-w-0 items-center gap-2.5 text-base font-semibold tracking-tight sm:text-lg">
          <span data-slot="page-header-name" className="min-w-0 truncate">
            {data.master.name}
          </span>
          <span className="text-muted-foreground/40 font-normal" aria-hidden>
            /
          </span>
          <span
            data-slot="master-section"
            className="text-muted-foreground shrink-0 font-medium"
          >
            Gantt
          </span>
        </h1>
        <GanttDockHide>
          <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <HealthBadge health={healthKey} />
            {canManage ? (
              <Link
                href={`/masters/${id}/edit`}
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                Edit members
              </Link>
            ) : null}
          </p>
        </GanttDockHide>
      </div>
      <GanttView
        projectId={id}
        initialTasks={data.tasks}
        initialCpm={data.cpm}
        initialContractDeadlines={data.contractDeadlines}
        initialBaselines={data.baselines}
        contractMilestones={data.contractMilestones}
        canEdit={false}
        role={session.role_name}
        actorId={session.sub}
        today={data.today}
        packages={[]}
        groups={data.groups}
        variant="master"
        initialInterfaceLinks={data.interfaceLinks}
        initialCpmOverlay={data.overlay}
        initialSegments={data.segments}
        initialOverallocation={data.overallocation}
        interfacePicker={data.picker}
        canManageLinks={canManage}
      />
    </PageShell>
  );
}
