import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireProjectOrNotFound } from "@/lib/live/resolve-project";

import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { requireSession } from "@/modules/auth/actions";
import { fieldControlTabAction } from "@/modules/field-control/actions";
import {
  FIELD_CONTROL_TABS,
  type FieldControlTab,
} from "@/modules/field-control/tabs";
import { FieldControlClient } from "@/modules/field-control/field-control-client";
import { getPrimaryContract } from "@/modules/contracts/store";
import { changeOrderNoun } from "@/modules/contracts/vocabulary";
import { ensureContractLibrary } from "@/modules/contracts/library";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
};

export default async function FieldControlPage({ params, searchParams }: Props) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "projects.view");
  const { id } = await params;
  const { tab } = await searchParams;
  await requireProjectOrNotFound(id);
  const initialTab: FieldControlTab = (FIELD_CONTROL_TABS as readonly string[]).includes(
    tab ?? ""
  )
    ? (tab as FieldControlTab)
    : "rfis";
  const data = await fieldControlTabAction(id, initialTab);
  ensureContractLibrary();
  const contract = getPrimaryContract(id);
  const changeNoun = changeOrderNoun(contract);

  return (
    <PageShell>
      <PageHeader
        title="Field control"
        description={`RFIs, submittals, ${changeNoun}s, punch, QA, meetings, automations, markups, trash.`}
      />
      <FieldControlClient
        projectId={id}
        initial={data}
        initialTab={initialTab}
        role={session.role_name}
        changeOrderNoun={changeNoun}
      />
    </PageShell>
  );
}
