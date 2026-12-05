import { notFound } from "next/navigation";

import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireSession } from "@/modules/auth/actions";
import { getMasterGanttAction } from "@/modules/schedule/master-actions";
import { GanttView } from "@/modules/schedule/gantt-view";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type Props = { params: Promise<{ id: string }> };

/** Second-monitor master Gantt: chart only, no AppShell / master chrome. */
export default async function MasterGanttPopoutPage({ params }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "schedule.view", "/masters");
  const { id } = await params;
  const data = await getMasterGanttAction(id);
  if (!data) notFound();

  return (
    <GanttView
      variant="master-popout"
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
      initialInterfaceLinks={data.interfaceLinks}
      initialCpmOverlay={data.overlay}
      initialSegments={data.segments}
      interfacePicker={data.picker}
    />
  );
}
