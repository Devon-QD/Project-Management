import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { AppShell } from "@/components/layout/app-shell";
import { LivePermissionsHydrator } from "@/components/live-permissions-hydrator";
import { HighlightTarget } from "@/components/mentions/highlight-target";
import { MentionDirectoryProvider } from "@/components/mentions/mention-directory";
import { SIGNED_OUT_PATH } from "@/lib/auth/constants";
import { getLocalUser } from "@/lib/auth/local-users";
import { pageRedirect } from "@/lib/permissions/page-gates";
import { formatRoleNames, sessionRoleNames } from "@/lib/permissions/session-roles";
import { getSession } from "@/modules/auth/actions";
import { IdleTimeout } from "@/modules/auth/idle-timeout";
import { OrgBranding } from "@/components/layout/org-branding";
import { isSoftRail } from "@/lib/org/sidebar-brand";
import { mentionDirectory } from "@/modules/mentions/directory";
import { serializeLivePermissionMatrix } from "@/modules/users/roles-store";
import { ensureDemoOrgSettings, getOrgSettings, orgDisplayName } from "@/lib/org/settings-store";
import { ensureSqlSotHydrated } from "@/lib/persistence/request";
import { REQUEST_PATH_HEADER } from "@/lib/request-context";
import { sessionIsAdmin } from "@/lib/permissions/session-roles";
import { cachedUpdateCheck, refreshUpdateCheckSoon } from "@/modules/updates/store";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Auth gate lives in middleware; session here feeds the profile menu.
  // Demo seed is boot-only (first-empty DB). Do not insert CHAG-01 here —
  // Next can render this layout before persistence classifies `.data` as live.
  await ensureSqlSotHydrated();
  ensureDemoOrgSettings();
  const session = await getSession();
  // Middleware already verified the cookie, so no session here means it was revoked.
  if (!session) redirect(SIGNED_OUT_PATH);
  // A full page load this person may not see is answered here, before the
  // response starts (page-gates.ts). In-app clicks skip this layout or don't
  // ask for HTML; the page's own check sends those on.
  const requested = await headers();
  if (requested.get("accept")?.includes("text/html")) {
    const elsewhere = pageRedirect(session, requested.get(REQUEST_PATH_HEADER) ?? "");
    if (elsewhere) redirect(elsewhere);
  }
  // Prefer live local-user store over session cookie so admin renames show in the
  // profile badge even if the cookie was signed before the rename (or soft-nav
  // left a sticky shell briefly). Session remains the auth source of truth.
  const liveUser =
    session?.email != null ? getLocalUser(session.email) : undefined;
  const roleNames = liveUser
    ? sessionRoleNames(liveUser)
    : session
      ? sessionRoleNames(session)
      : [];
  const user = {
    fullName: liveUser?.full_name?.trim() || session?.full_name?.trim() || "User",
    email: session?.email ?? "",
    roleName: formatRoleNames(roleNames) || liveUser?.role_name || session?.role_name || null,
  };
  const directory = session ? mentionDirectory(session.org_id) : [];
  const orgSettings = session ? getOrgSettings(session.org_id) : null;
  const brandName = session ? orgDisplayName(session.org_id) : undefined;
  const permissionMatrix = serializeLivePermissionMatrix();
  // Admins see a dot on Settings when a newer version is out. Cached answer
  // only; a check older than six hours refreshes in the background.
  let updateVersion: string | null = null;
  if (sessionIsAdmin(session)) {
    const update = cachedUpdateCheck();
    if (update.available && update.latest) updateVersion = update.latest.version;
    refreshUpdateCheckSoon();
  }

  return (
    <MentionDirectoryProvider users={directory} viewerId={session?.sub ?? null}>
      <LivePermissionsHydrator entries={permissionMatrix} />
      {orgSettings ? <OrgBranding sidebarColor={orgSettings.sidebar_color} /> : null}
      <AppShell
        user={user}
        brandName={brandName}
        actorId={session?.sub ?? null}
        softRail={orgSettings ? isSoftRail(orgSettings.sidebar_color) : false}
        updateVersion={updateVersion}
      >
        <IdleTimeout />
        <Suspense fallback={null}>
          <HighlightTarget />
        </Suspense>
        {children}
      </AppShell>
    </MentionDirectoryProvider>
  );
}
