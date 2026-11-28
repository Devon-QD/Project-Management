import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireProjectOrNotFound } from "@/lib/live/resolve-project";
import { canWriteProject } from "@/lib/permissions/project-acl";

import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { requireSession } from "@/modules/auth/actions";
import { listPhotosAction } from "@/modules/field/actions";
import { FieldSiteNav } from "@/modules/field/field-site-nav";
import { PhotosClient } from "@/modules/field/photos-client";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = { params: Promise<{ id: string }> };

export default async function PhotosPage({ params }: Props) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "field.view");
  const { id } = await params;
  await requireProjectOrNotFound(id);
  const photos = await listPhotosAction(id);

  return (
    <PageShell>
      <PageHeader
        title="Photos · Site Mode"
        description="Captures with optional GPS (stubbed locally)."
      />
      <PhotosClient
        projectId={id}
        initial={photos}
        canEdit={canWriteProject(session, id) && session.role_name !== "Viewer"}
        siteMode
      />
      <FieldSiteNav projectId={id} active="photos" />
    </PageShell>
  );
}
