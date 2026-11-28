import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireProjectOrNotFound } from "@/lib/live/resolve-project";
import { canWriteProject } from "@/lib/permissions/project-acl";

import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { requireSession } from "@/modules/auth/actions";
import { listDailyLogsAction, listPhotosAction } from "@/modules/field/actions";
import { DailyLogsClient } from "@/modules/field/daily-logs-client";
import { FieldSiteNav } from "@/modules/field/field-site-nav";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ date?: string; site?: string }>;
};

export default async function DailyLogsPage({ params, searchParams }: Props) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "field.view");
  const { id } = await params;
  const sp = await searchParams;
  await requireProjectOrNotFound(id);
  const [logs, photos] = await Promise.all([
    listDailyLogsAction(id),
    listPhotosAction(id),
  ]);

  return (
    <PageShell>
      <PageHeader
        title="Site diary"
        description="Weather from the site pin · photos from Field. One entry per day — not a task list."
        backHref={`/projects/${id}/field`}
        crumbs={[
          { label: "Field", href: `/projects/${id}/field` },
          { label: "Site diary" },
        ]}
      />
      <DailyLogsClient
        projectId={id}
        initial={logs}
        photos={photos}
        canEdit={canWriteProject(session, id) && session.role_name !== "Viewer"}
        siteMode={sp.site === "1"}
      />
      <FieldSiteNav projectId={id} active="diary" />
    </PageShell>
  );
}
