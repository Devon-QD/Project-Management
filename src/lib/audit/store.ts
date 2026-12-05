import { createHash, randomUUID } from "node:crypto";

import { canonicalJson } from "@/lib/audit/chain";
import { enqueueAudit, isPersistenceActive } from "@/lib/persistence/state";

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
  session_id?: string | null;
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
  session_id?: string | null;
  request_id: string | null;
  prev_hash: string | null;
  hash: string;
};

/**
 * With persistence active every row goes to the unified `audit_log` table
 * (see src/lib/audit/query.ts for reads). `authEvents` then only caches the
 * last few hundred auth rows for failed-login counting; `auditLogs` is the
 * memory-mode (tests / DATA_BACKEND=memory) fallback.
 */
const authEvents: AuthEventRecord[] = [];
const auditLogs: AuditLogRecord[] = [];
const AUTH_CACHE_MAX = 500;

export function _memoryAuditRows() {
  return [...auditLogs];
}

export function _primeAuthEventCache(rows: AuthEventRecord[]) {
  authEvents.splice(0, authEvents.length, ...rows.slice(-AUTH_CACHE_MAX));
}

function chainHash(prev: string | null, payload: string) {
  return createHash("sha256")
    .update(`${prev ?? ""}${payload}`)
    .digest("hex");
}

export function appendAuthEvent(
  input: Omit<AuthEventRecord, "id" | "occurred_at" | "prev_hash" | "hash">
): AuthEventRecord {
  const prev = authEvents.at(-1)?.hash ?? null;
  const fields = {
    ...input,
    session_id: input.session_id ?? null,
    id: randomUUID(),
    occurred_at: new Date().toISOString(),
  };
  const row: AuthEventRecord = {
    ...fields,
    prev_hash: prev,
    hash: chainHash(prev, canonicalJson(fields)),
  };
  authEvents.push(row);
  if (isPersistenceActive()) {
    if (authEvents.length > AUTH_CACHE_MAX) authEvents.shift();
    enqueueAudit({
      occurred_at: row.occurred_at,
      org_id: row.org_id,
      actor_id: row.user_id,
      actor_name: null,
      actor_email: row.email_attempted,
      actor_role: null,
      action: `auth.${row.event_type}`,
      source: "auth",
      event_key: row.event_type,
      entity_type: "session",
      entity_id: row.user_id,
      entity_label: row.email_attempted,
      project_id: null,
      before_data: null,
      after_data: null,
      changed_fields: [],
      ip: row.ip,
      user_agent: row.user_agent,
      session_id: row.session_id ?? null,
      request_id: row.request_id,
      metadata: {
        email_attempted: row.email_attempted,
        city: row.city,
        region: row.region,
        country: row.country,
        new_device: row.new_device,
        new_country: row.new_country,
        suspicious: row.suspicious,
        suspicious_reason: row.suspicious_reason,
        failure_reason: row.failure_reason,
      },
    });
  }
  return row;
}

export function appendAuditLog(
  input: Omit<AuditLogRecord, "id" | "occurred_at" | "prev_hash" | "hash">
): AuditLogRecord {
  const prev =
    [...auditLogs].reverse().find((r) => r.org_id === input.org_id)?.hash ??
    null;
  const fields = {
    ...input,
    id: randomUUID(),
    occurred_at: new Date().toISOString(),
  };
  const row: AuditLogRecord = {
    ...fields,
    prev_hash: prev,
    hash: chainHash(prev, canonicalJson(fields)),
  };
  if (isPersistenceActive()) {
    enqueueAudit({
      occurred_at: row.occurred_at,
      org_id: row.org_id,
      actor_id: row.actor_id,
      actor_name: row.actor_name,
      actor_email: row.actor_email,
      actor_role: row.actor_role,
      action: row.action,
      source: "action",
      event_key: null,
      entity_type: row.entity_type,
      entity_id: row.entity_id,
      entity_label: row.entity_label,
      project_id: row.project_id,
      before_data: row.before_data ?? null,
      after_data: row.after_data ?? null,
      changed_fields: row.changed_fields,
      ip: row.ip,
      user_agent: row.user_agent,
      session_id: row.session_id ?? null,
      request_id: row.request_id,
      metadata: {},
    });
  } else {
    auditLogs.push(row);
  }
  return row;
}

export type AuthEventFilter = "all" | "logins" | "logouts" | "suspicious";
export type AuditActionFilter = "all" | "changes" | "logouts";

const LOGIN_AUTH_TYPES = new Set([
  "login_success",
  "login_failed",
  "login_mfa_pending",
  "mfa_success",
  "mfa_failed",
]);

function matchesAuthFilter(row: AuthEventRecord, filter: AuthEventFilter) {
  if (filter === "all") return true;
  if (filter === "logouts") return row.event_type === "logout";
  if (filter === "suspicious") return row.suspicious;
  return LOGIN_AUTH_TYPES.has(row.event_type);
}

function matchesAuditFilter(row: AuditLogRecord, filter: AuditActionFilter) {
  if (filter === "all") return true;
  if (filter === "logouts") return row.action === "logout";
  // Changes = mutating activity (everything except session logout)
  return row.action !== "logout";
}

export function listAuthEvents(
  limit = 100,
  filter: AuthEventFilter = "all"
) {
  return authEvents
    .filter((r) => matchesAuthFilter(r, filter))
    .slice(-limit)
    .reverse();
}

export function listAuditLogs(
  orgId: string,
  limit = 100,
  filter: AuditActionFilter = "all"
) {
  return auditLogs
    .filter((r) => r.org_id === orgId && matchesAuditFilter(r, filter))
    .slice(-limit)
    .reverse();
}

/** Memory-mode chain check: every link and every row's hash. */
export function verifyAuditChain(orgId: string): {
  ok: boolean;
  checked: number;
  broken_at?: string;
} {
  const rows = auditLogs.filter((r) => r.org_id === orgId);
  let prev: string | null = null;
  for (const row of rows) {
    const { prev_hash, hash, ...fields } = row;
    if (prev_hash !== prev || chainHash(prev_hash, canonicalJson(fields)) !== hash) {
      return { ok: false, checked: rows.length, broken_at: row.id };
    }
    prev = hash;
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
