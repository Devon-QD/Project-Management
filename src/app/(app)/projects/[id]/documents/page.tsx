import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireProjectOrNotFound } from "@/lib/live/resolve-project";
import { canWriteProject } from "@/lib/permissions/project-acl";

import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { requireSession } from "@/modules/auth/actions";
import {
  listDocumentLinksAction,
  listDocumentsAction,
} from "@/modules/documents/actions";
import { DocumentsClient } from "@/modules/documents/documents-client";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ type?: string }>;
};

export default async function ProjectDocumentsPage({ params, searchParams }: Props) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "documents.view");
  const { id } = await params;
  const sp = await searchParams;
  await requireProjectOrNotFound(id);
  const drawingsOnly = sp.type === "drawing";
  const [docs, extra] = await Promise.all([
    listDocumentsAction(id),
    listDocumentLinksAction(id),
  ]);

  return (
    <PageShell>
      <PageHeader
        title={drawingsOnly ? "Drawing register" : "Documents"}
        description={
          drawingsOnly
            ? "Current revision vs SUPERSEDED stamp. Link drawings to schedule tasks."
            : "Revisions tracked per file. Drawings show a superseded stamp on older revs."
        }
        crumbs={
          drawingsOnly
            ? [
                { label: "Field", href: `/projects/${id}/field` },
                { label: "Drawing register" },
              ]
            : undefined
        }
        backHref={drawingsOnly ? `/projects/${id}/field` : undefined}
      />
      <DocumentsClient
        projectId={id}
        initial={docs}
        canEdit={canWriteProject(session, id) && session.role_name !== "Viewer"}
        tasks={extra.tasks}
        links={extra.links}
        drawingsOnly={drawingsOnly}
      />
    </PageShell>
  );
}
