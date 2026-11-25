import { notFound } from "next/navigation";

import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireSession } from "@/modules/auth/actions";
import {
  getProjectProcurementMetaAction,
  listProjectPackagesAction,
} from "@/modules/procurement/packages/actions";
import { ProjectProcurementClient } from "@/modules/procurement/packages/project-procurement-client";
import { getProject } from "@/modules/projects/store";

type Props = { params: Promise<{ id: string }> };

export default async function ProjectProcurementPage({ params }: Props) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "procurement.view");
  const { id } = await params;
  const project = getProject(id);
  if (!project) notFound();

  const [packages, meta] = await Promise.all([
    listProjectPackagesAction(id),
    getProjectProcurementMetaAction(id),
  ]);

  return (
    <PageShell>
      <PageHeader
        title="Procurement"
        description={`Packages for ${project.code} with TURHCL A–H phase tracker. Working-day plans use Mon–Fri (TT holidays). Org /procurement stays the rollup.`}
      />
      <ProjectProcurementClient
        projectId={id}
        initialPackages={packages}
        meta={meta ?? { tasks: [], costCodes: [] }}
        canCreate={
          session.role_name !== "Viewer" && session.role_name !== "Client"
        }
        canEdit={
          session.role_name !== "Viewer" && session.role_name !== "Client"
        }
      />
    </PageShell>
  );
}
