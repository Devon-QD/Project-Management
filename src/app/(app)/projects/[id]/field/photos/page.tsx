import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { notFound } from "next/navigation";

import { PageHeader } from "@/components/page-header";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { requireSession } from "@/modules/auth/actions";
import { listPhotosAction } from "@/modules/field/actions";
import { PhotosClient } from "@/modules/field/photos-client";
import { getProject } from "@/modules/projects/store";

type Props = { params: Promise<{ id: string }> };

export default async function PhotosPage({ params }: Props) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "field.view");
  const { id } = await params;
  if (!getProject(id)) notFound();
  const photos = await listPhotosAction(id);

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title="Photos · Site Mode"
        description="Captures with optional GPS (stubbed locally)."
      />
      <PhotosClient
        projectId={id}
        initial={photos}
        canEdit={session.role_name !== "Viewer"}
        siteMode
      />
    </div>
  );
}
