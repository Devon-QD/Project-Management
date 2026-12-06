import { headers } from "next/headers";

import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { getLocalUser } from "@/lib/auth/local-users";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { runtimePublicUrl } from "@/lib/install/config";
import { getOrgSettings } from "@/lib/org/settings-store";
import { requireSession } from "@/modules/auth/actions";
import { SecurityUserCard } from "@/modules/settings/security-user-card";
import { SsoStatusCard } from "@/modules/settings/sso-status-card";

export default async function OrgSecuritySettingsPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "settings.manage", "/settings");
  const settings = getOrgSettings(session.org_id);
  const live = getLocalUser(session.email);
  const h = await headers();
  const configured = runtimePublicUrl();
  const origin = configured
    ? new URL(configured).origin
    : `${h.get("x-forwarded-proto")?.split(",")[0]?.trim() || "http"}://${h.get("x-forwarded-host")?.split(",")[0]?.trim() || h.get("host") || "localhost"}`;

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
      <SsoStatusCard origin={origin} />
    </PageShell>
  );
}
