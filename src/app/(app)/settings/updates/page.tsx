import { redirect } from "next/navigation";

import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { sessionIsAdmin } from "@/lib/permissions/session-roles";
import { requireSession } from "@/modules/auth/actions";
import { checkForUpdate, updateOverview } from "@/modules/updates/store";
import { UpdatesClient } from "@/modules/updates/updates-client";

export const dynamic = "force-dynamic";

export default async function UpdatesSettingsPage() {
  const session = await requireSession();
  if (!sessionIsAdmin(session)) redirect("/settings");
  // Uses the cached answer unless it is over six hours old.
  await checkForUpdate();
  return (
    <PageShell rhythm="loose">
      <PageHeader
        title="Updates"
        description="New versions show here. Nothing is installed until an Admin presses Install update."
        backHref="/settings"
        crumbs={[{ label: "Settings", href: "/settings" }, { label: "Updates" }]}
      />
      <UpdatesClient initial={updateOverview()} />
    </PageShell>
  );
}
