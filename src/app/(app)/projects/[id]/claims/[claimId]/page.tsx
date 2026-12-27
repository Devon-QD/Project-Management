import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { notFound } from "next/navigation";
import { requireProjectOrNotFound } from "@/lib/live/resolve-project";

import { PageShell } from "@/components/page-shell";
import { hasPermission } from "@/lib/permissions/check";
import { ClaimDetailClient } from "@/modules/contracts/claim-detail-client";
import {
  getClaim,
  listProjectDeadlines,
} from "@/modules/contracts/store";
import { requireSession } from "@/modules/auth/actions";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = { params: Promise<{ id: string; claimId: string }> };

export default async function ProjectClaimDetailPage({ params }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "claims.view");
  const { id, claimId } = await params;
  await requireProjectOrNotFound(id);
  const claim = getClaim(claimId);
  if (!claim || claim.project_id !== id) notFound();
  const deadlines = listProjectDeadlines(id).filter((d) => d.source_id === claim.id);

  return (
    <PageShell>
      <h2 className="text-lg font-semibold">Claim detail</h2>
      <ClaimDetailClient projectId={id} claim={claim}
        deadlines={deadlines}
        canEdit={hasPermission(session, "claims.edit", { projectId: id })}
        canSettle={hasPermission(session, "claims.manage", { projectId: id })}
      />
    </PageShell>
  );
}