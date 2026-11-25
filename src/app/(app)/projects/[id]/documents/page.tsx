import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { notFound } from "next/navigation";

import { PageHeader } from "@/components/page-header";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { requireSession } from "@/modules/auth/actions";
import { listDocumentsAction } from "@/modules/documents/actions";
import { DocumentsClient } from "@/modules/documents/documents-client";
import { getProject } from "@/modules/projects/store";

type Props = { params: Promise<{ id: string }> };

export default async function ProjectDocumentsPage({ params }: Props) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "documents.view");
  const { id } = await params;
  if (!getProject(id)) notFound();
  const docs = await listDocumentsAction(id);

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader title="Documents" description="Revisions tracked per file." />
      <DocumentsClient
        projectId={id}
        initial={docs}
        canEdit={session.role_name !== "Viewer"}
      />
    </div>
  );
}
