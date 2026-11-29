import { notFound } from "next/navigation";

import { PageShell } from "@/components/page-shell";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireProjectOrNotFound } from "@/lib/live/resolve-project";
import { requireSession } from "@/modules/auth/actions";
import { getProjectRoadmapAction } from "@/modules/roadmap/actions";
import { RoadmapClient } from "@/modules/roadmap/roadmap-client";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = { params: Promise<{ id: string }> };

export default async function ProjectRoadmapPage({ params }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "projects.view");
  const { id } = await params;
  await requireProjectOrNotFound(id);
  const data = await getProjectRoadmapAction(id);
  if (!data) notFound();

  return (
    <PageShell width="wide" rhythm="dense">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">Roadmap</h2>
        <p className="text-muted-foreground text-sm">
          Milestone and placed tasks on the same schedule — drag into Now /
          Next / Later or a target quarter.
        </p>
      </div>
      <RoadmapClient
        scope="project"
        projectId={id}
        initialItems={data.items}
        canEdit={data.canEdit}
        stakeholderDefault={data.stakeholderDefault}
      />
    </PageShell>
  );
}
