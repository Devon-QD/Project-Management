import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { getOrgSettings } from "@/lib/org/settings-store";
import { requireSession } from "@/modules/auth/actions";
import { OrgSettingsForm } from "@/modules/settings/org-settings-form";

export default async function OrganizationSettingsPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "settings.manage", "/settings");
  const settings = getOrgSettings(session.org_id);

  return (
    <PageShell rhythm="loose">
      <PageHeader
        title="Organization"
        description="Name and sidebar branding for everyone in this organisation."
        backHref="/settings"
        crumbs={[
          { label: "Settings", href: "/settings" },
          { label: "Organization" },
        ]}
      />
      <OrgSettingsForm
        initialName={settings.display_name}
        initialColor={settings.sidebar_color}
      />
    </PageShell>
  );
}