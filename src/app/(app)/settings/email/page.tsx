import { PageHeader } from "@/components/page-header";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import {
  getEmailSettingsAction,
  listEmailMessagesAction,
} from "@/modules/email/actions";
import { EmailSettingsForm } from "@/modules/email/email-settings-form";
import { requireSession } from "@/modules/auth/actions";

export default async function EmailSettingsPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "email_settings.manage");
  const [settings, messages] = await Promise.all([
    getEmailSettingsAction(),
    listEmailMessagesAction(),
  ]);

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title="Email"
        description="Configure SMTP or Resend. Secrets stay server-side (Vault/env stub)."
      />
      <EmailSettingsForm initial={settings} initialMessages={messages} />
    </div>
  );
}
