import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { requireSession } from "@/modules/auth/actions";
import { getNotificationPrefsAction } from "@/modules/notifications/actions";
import { NotificationPrefsForm } from "@/modules/notifications/prefs-form";

export default async function NotificationPrefsPage() {
  await requireSession();
  const prefs = await getNotificationPrefsAction();

  return (
    <PageShell>
      <PageHeader
        title="Notification preferences"
        description="Quiet hours, digest, and email toggles."
      />
      <NotificationPrefsForm initial={prefs} />
    </PageShell>
  );
}
