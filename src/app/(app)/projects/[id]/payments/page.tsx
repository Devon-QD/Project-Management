import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireProjectOrNotFound } from "@/lib/live/resolve-project";
import Link from "next/link";

import { PageShell } from "@/components/page-shell";
import { requireSession } from "@/modules/auth/actions";
import { ensureContractLibrary } from "@/modules/contracts/library";
import { PaymentsClient } from "@/modules/contracts/payments-client";
import { RegisterExportBar } from "@/modules/contracts/register-export-bar";
import { AwaitingActionList } from "@/modules/contracts/awaiting-action-client";
import { contractExposure } from "@/modules/contracts/exposure";
import { listCompletionDates } from "@/modules/contracts/store";
import {
  getPrimaryContract,
  listCertificates,
  listProjectDeadlines,
  listSecurities,
} from "@/modules/contracts/store";
import { listChangeOrders } from "@/modules/field-control/store";
import { listPayApps } from "@/modules/scale/store";
import { sideLabel } from "@/modules/contracts/vocabulary";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = { params: Promise<{ id: string }> };

export default async function ProjectPaymentsPage({ params }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "certificates.view");
  const { id } = await params;
  await requireProjectOrNotFound(id);

  ensureContractLibrary();
  const contract = getPrimaryContract(id);
  if (!contract) {
    return (
      <PageShell>
        <h2 className="text-lg font-semibold">Payments &amp; variations</h2>
        <p className="text-muted-foreground text-sm">
          Set up the contract profile first.{" "}
          <Link className="underline" href={`/projects/${id}/contract`}>
            Contract tab
          </Link>
        </p>
      </PageShell>
    );
  }

  const statements = listPayApps(id).filter(
    (p) => !p.contract_id || p.contract_id === contract.id
  );
  const certificates = listCertificates(id, contract.id);
  const variations = listChangeOrders(id);
  const securities = listSecurities(id, contract.id);
  const deadlines = listProjectDeadlines(id);
  const exposure = contractExposure(id);
  const eots = listCompletionDates(contract.id);
  const includeVariations = true;

  return (
    <PageShell>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">
            {contract.our_side === "employer"
              ? "Payments & variations"
              : "Payments"}
          </h2>
          <p className="text-muted-foreground text-sm">
            Our side: {sideLabel(contract.our_side)}. Statements, certificates (Cl. 14),
            securities, and EOT. Clause numbers only.
          </p>
        </div>
        <RegisterExportBar projectId={id} />
      </div>
      {contract.our_side === "engineer" ? (
        <div className="mb-6">
          <h3 className="mb-2 text-sm font-semibold">Awaiting our action</h3>
          <AwaitingActionList
            deadlines={deadlines}
            empty="Nothing waiting on the Engineer right now."
          />
        </div>
      ) : null}
      {eots.length ? (
        <p className="text-muted-foreground mb-4 text-xs">
          EOT granted: {eots.map((e) => `${e.number} +${e.days_granted}d`).join(" · ")}
        </p>
      ) : null}
      <PaymentsClient
        projectId={id}
        contract={contract}
        statements={statements}
        certificates={certificates}
        variations={variations}
        securities={securities}
        deadlines={deadlines}
        exposure={exposure}
        includeVariations={includeVariations}
      />
    </PageShell>
  );
}
