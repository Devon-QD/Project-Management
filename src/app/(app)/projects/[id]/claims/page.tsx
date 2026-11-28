import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireProjectOrNotFound } from "@/lib/live/resolve-project";

import { PageShell } from "@/components/page-shell";
import { ClaimsRegisterClient } from "@/modules/contracts/claims-register-client";
import { RegisterExportBar } from "@/modules/contracts/register-export-bar";
import {
  getPrimaryContract,
  listClaims,
  listNotices,
  listProjectDeadlines,
} from "@/modules/contracts/store";
import { requireSession } from "@/modules/auth/actions";
import { ensureContractLibrary } from "@/modules/contracts/library";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = { params: Promise<{ id: string }> };

export default async function ProjectClaimsPage({ params }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "claims.view");
  const { id } = await params;
  await requireProjectOrNotFound(id);

  ensureContractLibrary();
  const contract = getPrimaryContract(id);
  const claims = listClaims(id);
  const notices = listNotices(id);
  const deadlines = listProjectDeadlines(id);

  return (
    <PageShell>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Claims &amp; notices</h2>
          <p className="text-muted-foreground text-sm">
            Cl. 20 / 20.2 register with contractual countdowns and mandatory time-bar tasks.
          </p>
        </div>
        {contract ? <RegisterExportBar projectId={id} /> : null}
      </div>
      <ClaimsRegisterClient
        projectId={id}
        contract={contract}
        claims={claims}
        notices={notices}
        deadlines={deadlines}
      />
    </PageShell>
  );
}