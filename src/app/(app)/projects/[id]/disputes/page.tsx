import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireProjectOrNotFound } from "@/lib/live/resolve-project";
import Link from "next/link";

import { PageShell } from "@/components/page-shell";
import { requireSession } from "@/modules/auth/actions";
import { ensureContractLibrary } from "@/modules/contracts/library";
import { DisputesClient } from "@/modules/contracts/disputes-client";
import { getPrimaryContract, listDisputes } from "@/modules/contracts/store";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = { params: Promise<{ id: string }> };

export default async function DisputesPage({ params }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "disputes.view");
  const { id } = await params;
  await requireProjectOrNotFound(id);

  ensureContractLibrary();
  const contract = getPrimaryContract(id);
  if (!contract) {
    return (
      <PageShell>
        <h2 className="text-lg font-semibold">Disputes</h2>
        <p className="text-muted-foreground text-sm">
          Set up the contract profile first.{" "}
          <Link className="underline" href={`/projects/${id}/contract`}>
            Contract tab
          </Link>
        </p>
      </PageShell>
    );
  }

  return (
    <PageShell>
      <div className="mb-4">
        <h2 className="text-lg font-semibold">Disputes</h2>
        <p className="text-muted-foreground text-sm">
          DAAB/DAB referral clocks (Cl. 20.4 / 21.4). Calendar days. Clause numbers only.
        </p>
      </div>
      <DisputesClient
        projectId={id}
        contract={contract}
        disputes={listDisputes(id, contract.id)}
      />
    </PageShell>
  );
}