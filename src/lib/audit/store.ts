import { createHash, randomUUID } from "node:crypto";

export type AuthEventRecord = {
  id: string;
  org_id: string | null;
  occurred_at: string;
  event_type: string;
  user_id: string | null;
  email_attempted: string | null;
  ip: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  user_agent: string | null;
  new_device: boolean;
  new_country: boolean;
  suspicious: boolean;
  suspicious_reason: string | null;
  failure_reason: string | null;
  request_id: string | null;
  prev_hash: string | null;
  hash: string;
};

export type AuditLogRecord = {
  id: string;
  org_id: string;
  occurred_at: string;
  actor_id: string | null;
  actor_name: string | null;
  actor_email: string | null;
  actor_role: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  entity_label: string | null;
  project_id: string | null;
  before_data: unknown;
  after_data: unknown;
  changed_fields: string[];
  ip: string | null;
  user_agent: string | null;
  request_id: string | null;
  prev_hash: string | null;
  hash: string;
};

const authEvents: AuthEventRecord[] = [];
const auditLogs: AuditLogRecord[] = [];

function chainHash(prev: string | null, payload: string) {
  return createHash("sha256")
    .update(`${prev ?? ""}${payload}`)
    .digest("hex");
}

export function appendAuthEvent(
  input: Omit<AuthEventRecord, "id" | "occurred_at" | "prev_hash" | "hash">
): AuthEventRecord {
  const prev = authEvents.at(-1)?.hash ?? null;
  const occurred_at = new Date().toISOString();
  const id = randomUUID();
  const hash = chainHash(prev, JSON.stringify({ ...input, id, occurred_at }));
  const row: AuthEventRecord = {
    ...input,
    id,
    occurred_at,
    prev_hash: prev,
    hash,
  };
  authEvents.push(row);
  return row;
}

export function appendAuditLog(
  input: Omit<AuditLogRecord, "id" | "occurred_at" | "prev_hash" | "hash">
): AuditLogRecord {
  const prev =
    [...auditLogs].reverse().find((r) => r.org_id === input.org_id)?.hash ??
    null;
  const occurred_at = new Date().toISOString();
  const id = randomUUID();
  const hash = chainHash(prev, JSON.stringify({ ...input, id, occurred_at }));
  const row: AuditLogRecord = {
    ...input,
    id,
    occurred_at,
    prev_hash: prev,
    hash,
  };
  auditLogs.push(row);
  return row;
}

export function listAuthEvents(limit = 100) {
  return authEvents.slice(-limit).reverse();
}

export function listAuditLogs(orgId: string, limit = 100) {
  return auditLogs
    .filter((r) => r.org_id === orgId)
    .slice(-limit)
    .reverse();
}

export function verifyAuditChain(orgId: string): {
  ok: boolean;
  checked: number;
} {
  const rows = auditLogs.filter((r) => r.org_id === orgId);
  let prev: string | null = null;
  for (const row of rows) {
    if (row.prev_hash !== prev) return { ok: false, checked: rows.length };
    prev = row.hash;
  }
  return { ok: true, checked: rows.length };
}

/** Failed logins in window for suspicious rules. */
export function countRecentFailedLogins(opts: {
  email?: string;
  ip?: string | null;
  withinMs: number;
}) {
  const since = Date.now() - opts.withinMs;
  return authEvents.filter((e) => {
    if (!e.event_type.startsWith("login_failed")) return false;
    if (new Date(e.occurred_at).getTime() < since) return false;
    if (opts.email && e.email_attempted !== opts.email) return false;
    if (opts.ip && e.ip !== opts.ip) return false;
    return true;
  }).length;
}
