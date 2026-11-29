import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireSession } from "@/modules/auth/actions";
import { getOrgRoadmapAction } from "@/modules/roadmap/actions";
import { RoadmapClient } from "@/modules/roadmap/roadmap-client";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

export default async function OrgRoadmapPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "projects.view");
  const data = await getOrgRoadmapAction();

  return (
    <PageShell width="wide" rhythm="dense">
      <PageHeader
        title="Roadmap"
        description="Portfolio Now / Next / Later and quarterly horizons. Projects stay the source of truth."
      />
      <RoadmapClient
        scope="org"
        projectId={null}
        initialItems={data.items}
        canEdit={data.canEdit}
        stakeholderDefault={data.stakeholderDefault}
      />
    </PageShell>
  );
}
