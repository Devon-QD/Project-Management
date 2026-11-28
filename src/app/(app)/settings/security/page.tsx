import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { getLocalUser } from "@/lib/auth/local-users";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { getOrgSettings } from "@/lib/org/settings-store";
import { requireSession } from "@/modules/auth/actions";
import { SecurityUserCard } from "@/modules/settings/security-user-card";

export default async function OrgSecuritySettingsPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "settings.manage", "/settings");
  const settings = getOrgSettings(session.org_id);
  const live = getLocalUser(session.email);

  return (
    <PageShell rhythm="loose">
      <PageHeader
        title="Security"
        description="Organisation sign-in rules and your authenticator. Two-factor is off until you enable it here."
        backHref="/settings"
        crumbs={[
          { label: "Settings", href: "/settings" },
          { label: "Security" },
        ]}
      />
      <SecurityUserCard
        user={{
          fullName: live?.full_name?.trim() || session.full_name,
          email: session.email,
          roleName: live?.role_name || session.role_name,
        }}
        orgMfaEnabled={settings.mfa_enabled === true}
        totpEnrolled={Boolean(live?.mfa_secret)}
      />
    </PageShell>
  );
}
