import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireProjectOrNotFound } from "@/lib/live/resolve-project";
import Link from "next/link";

import { PageShell } from "@/components/page-shell";
import { requireSession } from "@/modules/auth/actions";
import { ensureContractLibrary } from "@/modules/contracts/library";
import { TakingOverClient } from "@/modules/contracts/taking-over-client";
import {
  getPrimaryContract,
  listCompletionEvents,
  listDnps,
} from "@/modules/contracts/store";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = { params: Promise<{ id: string }> };

export default async function TakingOverPage({ params }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "contracts.view");
  const { id } = await params;
  await requireProjectOrNotFound(id);

  ensureContractLibrary();
  const contract = getPrimaryContract(id);
  if (!contract) {
    return (
      <PageShell>
        <h2 className="text-lg font-semibold">Taking-over &amp; DNP</h2>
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
        <h2 className="text-lg font-semibold">Taking-over &amp; defects</h2>
        <p className="text-muted-foreground text-sm">
          Cl. 10 / 11 clocks in calendar days. Clause numbers only — no FIDIC
          wording. Mark project complete (all tasks done) issues TOC, starts
          DNP, and drafts retention / final account from certified amounts
          already held.
        </p>
      </div>
      <TakingOverClient
        projectId={id}
        contract={contract}
        events={listCompletionEvents(id, contract.id)}
        dnps={listDnps(id, contract.id)}
      />
    </PageShell>
  );
}
