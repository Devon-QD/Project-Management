import { PageHeader } from "@/components/page-header";
import { requireSession } from "@/modules/auth/actions";
import { getNotificationPrefsAction } from "@/modules/notifications/actions";
import { NotificationPrefsForm } from "@/modules/notifications/prefs-form";

export default async function NotificationPrefsPage() {
  await requireSession();
  const prefs = await getNotificationPrefsAction();

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title="Notification preferences"
        description="Quiet hours, digest, and email toggles."
      />
      <NotificationPrefsForm initial={prefs} />
    </div>
  );
}
