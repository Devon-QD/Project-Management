import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireProjectOrNotFound } from "@/lib/live/resolve-project";

import { PageShell } from "@/components/page-shell";
import { requireSession } from "@/modules/auth/actions";
import { buildProjectInsights } from "@/modules/insights/build";
import { InsightsPanel } from "@/modules/insights/insights-panel";
import { backfillTaskStatusEvents } from "@/modules/tasks/store";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = { params: Promise<{ id: string }> };

export default async function ProjectInsightsPage({ params }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "tasks.view");
  const { id } = await params;
  await requireProjectOrNotFound(id);
  // Best-effort once: seed events from existing task rows if Phase 1 backfill pending.
  backfillTaskStatusEvents();
  const insights = buildProjectInsights(id);

  return (
    <PageShell width="wide" rhythm="dense">
      <InsightsPanel insights={insights} />
    </PageShell>
  );
}
