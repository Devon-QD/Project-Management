import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import {
  getEmailSecretStatusAction,
  getEmailSettingsAction,
  listEmailMessagesAction,
} from "@/modules/email/actions";
import { EmailSettingsForm } from "@/modules/email/email-settings-form";
import { requireSession } from "@/modules/auth/actions";

export default async function EmailSettingsPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "email_settings.manage");
  const [settings, secrets, messages] = await Promise.all([
    getEmailSettingsAction(),
    getEmailSecretStatusAction(),
    listEmailMessagesAction(),
  ]);

  return (
    <PageShell>
      <PageHeader
        title="Email"
        description="Configure SMTP or Resend. Passwords and API keys are encrypted at rest and never sent to the browser."
      />
      <EmailSettingsForm initial={settings} initialSecrets={secrets} initialMessages={messages} />
    </PageShell>
  );
}
