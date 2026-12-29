import { formatIsoDate } from "@/lib/format";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireProjectOrNotFound } from "@/lib/live/resolve-project";
import Link from "next/link";

import { PageShell } from "@/components/page-shell";
import { ensureContractLibrary, listEditionOptions } from "@/modules/contracts/library";
import { ContractProfileClient } from "@/modules/contracts/contract-profile-client";
import { AwaitingActionList } from "@/modules/contracts/awaiting-action-client";
import { RegisterExportBar } from "@/modules/contracts/register-export-bar";
import {
  getPrimaryContract,
  listCompletionDates,
  listProjectDeadlines,
} from "@/modules/contracts/store";
import { requireSession } from "@/modules/auth/actions";
import { listProjectMembers } from "@/modules/projects/store";
import { landingHref, sideLabel } from "@/modules/contracts/vocabulary";
import { currentTimeForCompletion } from "@/modules/contracts/money";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ view?: string }>;
};

export default async function ProjectContractPage({ params, searchParams }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "contracts.view");
  const { id } = await params;
  const { view } = await searchParams;
  await requireProjectOrNotFound(id);

  ensureContractLibrary();
  const contract = getPrimaryContract(id);
  const editions = listEditionOptions();
  const members = listProjectMembers(id).map((m) => ({
    id: m.user_id,
    name: m.user_name,
  }));
  const deadlines = listProjectDeadlines(id);
  const eots = contract ? listCompletionDates(contract.id) : [];
  const tfc = contract ? currentTimeForCompletion(contract) : null;
  const showAwaiting = view === "awaiting" || contract?.our_side === "engineer";

  return (
    <PageShell>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Contract</h2>
          <p className="text-muted-foreground text-sm">
            Profile, clock, EOT, and {contract ? sideLabel(contract.our_side) : "our-side"} landing.
            Clause numbers only — no FIDIC wording.
          </p>
        </div>
        {contract ? <RegisterExportBar projectId={id} /> : null}
      </div>
      {contract ? (
        <p className="text-muted-foreground mb-4 text-xs">
          Default work view:{" "}
          <Link className="underline" href={landingHref(id, contract)}>
            {contract.default_view_key ?? contract.our_side}
          </Link>
          {tfc?.currentDate
            ? ` · Time for Completion ${formatIsoDate(tfc.currentDate)} (${tfc.currentDays} d, EOT +${tfc.grantedDays})`
            : null}
        </p>
      ) : null}
      {showAwaiting ? (
        <div className="mb-6">
          <h3 className="mb-2 text-sm font-semibold">Awaiting our action</h3>
          <AwaitingActionList
            deadlines={deadlines}
            empty="No open deadlines on our side."
          />
        </div>
      ) : null}
      {eots.length ? (
        <ul className="text-muted-foreground mb-4 text-xs">
          {eots.map((e) => (
            <li key={e.id}>
              {e.number}: +{e.days_granted} d → {formatIsoDate(e.new_completion_date)}
              {e.notes ? ` · ${e.notes}` : ""}
            </li>
          ))}
        </ul>
      ) : null}
      <ContractProfileClient
        projectId={id}
        contract={contract}
        editions={editions}
        members={members}
      />
    </PageShell>
  );
}