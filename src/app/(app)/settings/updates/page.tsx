import { redirect } from "next/navigation";

import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { backupSentence } from "@/lib/backup/alert";
import { readBackupStatus } from "@/lib/backup/status";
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
  const backup = readBackupStatus();
  return (
    <PageShell rhythm="loose">
      <PageHeader
        title="Updates"
        description="New versions show here. Nothing is installed until an Admin presses Install update."
        backHref="/settings"
        crumbs={[{ label: "Settings", href: "/settings" }, { label: "Updates" }]}
      />
      <section
        data-testid="backup-status"
        className={
          backup.state === "failed" || backup.state === "late"
            ? "border-destructive rounded-lg border p-4"
            : "rounded-lg border p-4"
        }
      >
        <h2 className="text-sm font-semibold">Backups</h2>
        <p className="mt-1 text-sm">{backupSentence(backup)}</p>
      </section>
      <UpdatesClient initial={updateOverview()} />
    </PageShell>
  );
}
