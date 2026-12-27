import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireProjectOrNotFound } from "@/lib/live/resolve-project";
import { canWriteProject } from "@/lib/permissions/project-acl";

import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { tzDateIso } from "@/lib/schedule/progress";
import { requireSession } from "@/modules/auth/actions";
import { FieldSiteNav } from "@/modules/field/field-site-nav";
import { PunchSiteClient } from "@/modules/field/punch-site-client";
import { fieldControlTabAction } from "@/modules/field-control/actions";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = { params: Promise<{ id: string }> };

export default async function FieldPunchPage({ params }: Props) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "punch.view");
  const { id } = await params;
  await requireProjectOrNotFound(id);
  const data = await fieldControlTabAction(id, "punch");

  return (
    <PageShell>
      <PageHeader
        title="Punch"
        description="Things to fix on site. The full list is under Control."
        backHref={`/projects/${id}/field`}
        crumbs={[
          { label: "Field", href: `/projects/${id}/field` },
          { label: "Punch" },
        ]}
      />
      <PunchSiteClient
        projectId={id}
        initial={data.punch ?? []}
        canEdit={canWriteProject(session, id)}
        today={tzDateIso()}
      />
      <FieldSiteNav projectId={id} active="punch" />
    </PageShell>
  );
}
