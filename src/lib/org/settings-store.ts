import { DEMO_ORG_ID } from "@/lib/permissions";
import { DEFAULT_SIDEBAR_COLOR } from "@/lib/org/sidebar-brand";
import { persistentMap, touch } from "@/lib/persistence/state";

export type OrgSettings = {
  org_id: string;
  display_name: string;
  sidebar_color: string;
  /** Org-wide 2FA gate. Default off — email+password only until an admin enables it. */
  mfa_enabled: boolean;
  updated_at: string;
};

const settings = persistentMap<OrgSettings>(
  "org_settings",
  () => new Map(),
  (r) => r.org_id
);

function defaults(orgId: string): OrgSettings {
  return {
    org_id: orgId,
    display_name: "",
    sidebar_color: DEFAULT_SIDEBAR_COLOR,
    mfa_enabled: false,
    updated_at: new Date().toISOString(),
  };
}

function coerceMfaEnabled(value: unknown): boolean {
  return value === true;
}

export function getOrgSettings(orgId: string): OrgSettings {
  const stored = settings.get(orgId);
  const base = defaults(orgId);
  if (!stored) return base;
  return {
    ...base,
    ...stored,
    // Live rows predate this column (null/undefined) — never treat that as on.
    mfa_enabled: coerceMfaEnabled(stored.mfa_enabled),
  };
}

/** Org 2FA is off unless an admin has explicitly enabled it. */
export function isOrgMfaEnabled(orgId: string): boolean {
  return getOrgSettings(orgId).mfa_enabled === true;
}

export function orgDisplayName(orgId: string, fallback = "EdgeProjects") {
  const name = getOrgSettings(orgId).display_name.trim();
  return name || fallback;
}

/**
 * Unauthenticated chrome (login / MFA) uses the stored organisation name,
 * not the product default. DEMO_ORG_ID first, then any other named org.
 */
export function loginBrandName(fallback = "EdgeProjects") {
  const primary = getOrgSettings(DEMO_ORG_ID).display_name.trim();
  if (primary) return primary;
  for (const row of settings.values()) {
    const name = String(row.display_name ?? "").trim();
    if (name) return name;
  }
  return fallback;
}

export function updateOrgSettings(
  orgId: string,
  patch: Partial<Pick<OrgSettings, "display_name" | "sidebar_color" | "mfa_enabled">>
) {
  const row = getOrgSettings(orgId);
  const next: OrgSettings = {
    ...row,
    display_name: patch.display_name !== undefined ? patch.display_name.trim() : row.display_name,
    sidebar_color: patch.sidebar_color ?? row.sidebar_color,
    mfa_enabled:
      patch.mfa_enabled !== undefined ? coerceMfaEnabled(patch.mfa_enabled) : row.mfa_enabled,
    updated_at: new Date().toISOString(),
  };
  settings.set(orgId, next);
  touch("org_settings");
  return next;
}

export function ensureDemoOrgSettings() {
  if (!settings.has(DEMO_ORG_ID)) {
    settings.set(DEMO_ORG_ID, defaults(DEMO_ORG_ID));
  }
}