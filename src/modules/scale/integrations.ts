import { randomUUID } from "node:crypto";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { persistentArray, touch } from "@/lib/persistence/state";
import { deleteOrgSecret, hasOrgSecret, setOrgSecret } from "@/lib/secrets/store";
import { getAccounting, getCalendarSync } from "@/modules/scale/store";

export const INTEGRATION_PROVIDERS = {
  calendar: ["outlook", "google"],
  accounting: ["quickbooks", "xero", "sage"],
} as const;

export type IntegrationKind = keyof typeof INTEGRATION_PROVIDERS;

/**
 * Per-org integration connection. Credentials live encrypted in org_secrets
 * under `secret_ref`; this row never holds them.
 */
export type IntegrationConnection = {
  id: string;
  org_id: string;
  kind: IntegrationKind;
  provider: string;
  /** connected = credentials stored; needs_credentials = legacy flag without any. */
  status: "connected" | "disconnected" | "needs_credentials";
  account_label: string | null;
  secret_ref: string | null;
  connected_at: string | null;
  connected_by: string | null;
  last_sync_at: string | null;
  last_error: string | null;
  updated_at: string;
};

const connections = persistentArray<IntegrationConnection>("integration_connections", () => []);

const secretName = (kind: IntegrationKind) => `integration:${kind}`;

/** Carries the old global calendar_sync / accounting_link flags into the demo org once. */
function adoptLegacy(orgId: string, kind: IntegrationKind): IntegrationConnection | null {
  if (orgId !== DEMO_ORG_ID) return null;
  const legacy =
    kind === "calendar"
      ? { provider: getCalendarSync().provider, connected: getCalendarSync().connected, last: getCalendarSync().last_sync_at }
      : { provider: getAccounting().provider, connected: getAccounting().connected, last: getAccounting().last_push_at };
  if (!legacy.connected || legacy.provider === "none") return null;
  const row: IntegrationConnection = {
    id: randomUUID(),
    org_id: orgId,
    kind,
    provider: legacy.provider,
    status: "needs_credentials",
    account_label: null,
    secret_ref: null,
    connected_at: legacy.last,
    connected_by: null,
    last_sync_at: legacy.last,
    last_error: null,
    updated_at: new Date().toISOString(),
  };
  connections.push(row);
  return row;
}

export function getIntegration(orgId: string, kind: IntegrationKind) {
  const row = connections.find((c) => c.org_id === orgId && c.kind === kind) ?? adoptLegacy(orgId, kind);
  if (!row) return null;
  return { ...row, has_credentials: !!row.secret_ref && hasOrgSecret(orgId, row.secret_ref) };
}

export type IntegrationView = NonNullable<ReturnType<typeof getIntegration>>;

export function connectIntegration(input: {
  org_id: string;
  kind: IntegrationKind;
  provider: string;
  account_label: string;
  credential: string;
  by: string;
}) {
  const name = secretName(input.kind);
  setOrgSecret(input.org_id, name, input.credential, input.by);
  const now = new Date().toISOString();
  const existing = connections.find((c) => c.org_id === input.org_id && c.kind === input.kind);
  const next: IntegrationConnection = {
    id: existing?.id ?? randomUUID(),
    org_id: input.org_id,
    kind: input.kind,
    provider: input.provider,
    status: "connected",
    account_label: input.account_label || null,
    secret_ref: name,
    connected_at: now,
    connected_by: input.by,
    last_sync_at: existing?.last_sync_at ?? null,
    last_error: null,
    updated_at: now,
  };
  if (existing) Object.assign(existing, next);
  else connections.push(next);
  touch("integration_connections");
  return getIntegration(input.org_id, input.kind)!;
}

export function disconnectIntegration(orgId: string, kind: IntegrationKind) {
  const row = connections.find((c) => c.org_id === orgId && c.kind === kind);
  if (!row) return null;
  if (row.secret_ref) deleteOrgSecret(orgId, row.secret_ref);
  Object.assign(row, {
    status: "disconnected",
    secret_ref: null,
    updated_at: new Date().toISOString(),
  });
  touch("integration_connections");
  return getIntegration(orgId, kind);
}
