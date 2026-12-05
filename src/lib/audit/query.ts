import {
  AuditChainVerifier,
  verifyAuditChainDb,
  type AuditChainReport,
} from "@/lib/audit/chain";
import { _memoryAuditRows, listAuthEvents } from "@/lib/audit/store";
import {
  attachSessionDisplay,
  type SessionLookup,
} from "@/lib/audit/session-display";
import { persistenceDb } from "@/lib/persistence/sync";

export { attachSessionDisplay } from "@/lib/audit/session-display";

export type AuditEntry = {
  id: string;
  seq: number;
  occurred_at: string;
  org_id: string | null;
  actor_id: string | null;
  actor_name: string | null;
  actor_email: string | null;
  actor_role: string | null;
  source: string;
  module: string;
  action: string;
  event_key: string | null;
  entity_type: string;
  entity_id: string | null;
  entity_label: string | null;
  project_id: string | null;
  before_data: Record<string, unknown> | null;
  after_data: Record<string, unknown> | null;
  changed_fields: string[];
  ip: string | null;
  user_agent: string | null;
  session_id: string | null;
  session_user_agent: string | null;
  session_ip: string | null;
  request_id: string | null;
  metadata: Record<string, unknown>;
  prev_hash: string | null;
  hash: string;
};

export type AuditFilters = {
  from?: string | null;
  to?: string | null;
  actor?: string | null;
  module?: string | null;
  entityType?: string | null;
  action?: string | null;
  projectId?: string | null;
  q?: string | null;
};

export type AuditFacets = {
  actors: { id: string; label: string }[];
  modules: string[];
  entityTypes: string[];
  actions: string[];
  projectIds: string[];
};

/** Date-only bounds are interpreted in the app's zone (America/Port_of_Spain, UTC-4). */
function dayStart(d: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d}T00:00:00-04:00` : d;
}
function dayEnd(d: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d}T23:59:59.999-04:00` : d;
}

function where(f: AuditFilters) {
  const clauses: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, v: unknown) => {
    params.push(v);
    clauses.push(sql.replace("?", `$${params.length}`));
  };
  if (f.from) add("occurred_at >= ?::timestamptz", dayStart(f.from));
  if (f.to) add("occurred_at <= ?::timestamptz", dayEnd(f.to));
  if (f.actor === "system") clauses.push("actor_id IS NULL");
  else if (f.actor) add("actor_id = ?", f.actor);
  if (f.module) add("module = ?", f.module);
  if (f.entityType) add("entity_type = ?", f.entityType);
  if (f.action) add("action = ?", f.action);
  if (f.projectId) add("project_id = ?", f.projectId);
  if (f.q) {
    params.push(`%${f.q.toLowerCase()}%`);
    const p = `$${params.length}`;
    clauses.push(
      `(lower(coalesce(entity_label,'')) LIKE ${p} OR lower(action) LIKE ${p} OR lower(coalesce(actor_name,'')) LIKE ${p} OR lower(coalesce(actor_email,'')) LIKE ${p} OR lower(coalesce(entity_id,'')) LIKE ${p} OR lower(coalesce(session_id,'')) LIKE ${p} OR lower(coalesce(before_data::text,'')) LIKE ${p} OR lower(coalesce(after_data::text,'')) LIKE ${p} OR lower(metadata::text) LIKE ${p})`
    );
  }
  return {
    sql: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "",
    params,
  };
}

/** Memory-mode fallback (tests / DATA_BACKEND=memory): adapt in-process rows. */
function memoryEntries(): AuditEntry[] {
  const logs = _memoryAuditRows().map((r, i): AuditEntry => ({
    ...r,
    seq: i,
    source: "action",
    module: r.entity_type,
    event_key: null,
    before_data: (r.before_data as Record<string, unknown>) ?? null,
    after_data: (r.after_data as Record<string, unknown>) ?? null,
    ...attachSessionDisplay(
      { session_id: r.session_id ?? null, ip: r.ip, user_agent: r.user_agent },
      new Map()
    ),
    metadata: {},
  }));
  const auth = listAuthEvents(10_000).map((e, i): AuditEntry => ({
    id: e.id,
    seq: i,
    occurred_at: e.occurred_at,
    org_id: e.org_id,
    actor_id: e.user_id,
    actor_name: null,
    actor_email: e.email_attempted,
    actor_role: null,
    source: "auth",
    module: "auth",
    action: `auth.${e.event_type}`,
    event_key: e.event_type,
    entity_type: "session",
    entity_id: e.user_id,
    entity_label: e.email_attempted,
    project_id: null,
    before_data: null,
    after_data: null,
    changed_fields: [],
    ip: e.ip,
    user_agent: e.user_agent,
    ...attachSessionDisplay(
      {
        session_id: e.session_id ?? null,
        ip: e.ip,
        user_agent: e.user_agent,
      },
      new Map()
    ),
    request_id: e.request_id,
    metadata: { suspicious: e.suspicious, failure_reason: e.failure_reason },
    prev_hash: e.prev_hash,
    hash: e.hash,
  }));
  return [...logs, ...auth].sort((a, b) =>
    b.occurred_at.localeCompare(a.occurred_at)
  );
}

function matches(e: AuditEntry, f: AuditFilters) {
  if (f.from && e.occurred_at < new Date(dayStart(f.from)).toISOString())
    return false;
  if (f.to && e.occurred_at > new Date(dayEnd(f.to)).toISOString())
    return false;
  if (f.actor === "system" ? e.actor_id : f.actor && e.actor_id !== f.actor)
    return false;
  if (f.module && e.module !== f.module) return false;
  if (f.entityType && e.entity_type !== f.entityType) return false;
  if (f.action && e.action !== f.action) return false;
  if (f.projectId && e.project_id !== f.projectId) return false;
  if (f.q && !JSON.stringify(e).toLowerCase().includes(f.q.toLowerCase()))
    return false;
  return true;
}

export async function queryAuditLog(
  filters: AuditFilters,
  page = 1,
  pageSize = 50
): Promise<{ rows: AuditEntry[]; total: number }> {
  const db = persistenceDb();
  const offset = Math.max(0, (page - 1) * pageSize);
  if (!db) {
    const all = memoryEntries().filter((e) => matches(e, filters));
    return { rows: all.slice(offset, offset + pageSize), total: all.length };
  }
  const w = where(filters);
  const total = Number(
    (
      await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM audit_log ${w.sql}`,
        w.params
      )
    ).rows[0]?.n ?? 0
  );
  const raw = (
    await db.query<AuditEntry>(
      `SELECT * FROM audit_log ${w.sql} ORDER BY seq DESC LIMIT ${Number(pageSize)} OFFSET ${Number(offset)}`,
      w.params
    )
  ).rows;
  const sids = [
    ...new Set(raw.map((r) => r.session_id).filter((id): id is string => !!id)),
  ];
  const sessionMap = new Map<string, SessionLookup>();
  if (sids.length) {
    const found = (
      await db.query<{ sid: string; user_agent: string | null; ip: string | null }>(
        `SELECT sid, user_agent, ip FROM user_sessions WHERE sid = ANY($1::text[])`,
        [sids]
      )
    ).rows;
    for (const s of found) sessionMap.set(s.sid, s);
  }
  const rows: AuditEntry[] = raw.map((r) => ({
    ...r,
    ...attachSessionDisplay(r, sessionMap),
  }));
  return { rows, total };
}

/** The audit columns a record's own history (task activity timeline) needs. */
export type EntityAuditRow = Pick<
  AuditEntry,
  | "id"
  | "occurred_at"
  | "actor_id"
  | "actor_name"
  | "source"
  | "action"
  | "changed_fields"
  | "before_data"
  | "after_data"
>;

/**
 * One record's audit rows in this org, newest first (uses the
 * (entity_type, entity_id) index). Capped: the timeline shows recent history.
 */
export async function listEntityAudit(opts: {
  orgId: string;
  entityType: string;
  entityId: string;
  limit?: number;
}): Promise<EntityAuditRow[]> {
  const limit = Math.max(1, Math.min(500, Math.trunc(opts.limit ?? 200)));
  const db = persistenceDb();
  if (!db) {
    return memoryEntries()
      .filter(
        (e) =>
          e.org_id === opts.orgId &&
          e.entity_type === opts.entityType &&
          e.entity_id === opts.entityId
      )
      .slice(0, limit)
      .map((e) => ({
        id: e.id,
        occurred_at: e.occurred_at,
        actor_id: e.actor_id,
        actor_name: e.actor_name,
        source: e.source,
        action: e.action,
        changed_fields: e.changed_fields ?? [],
        before_data: e.before_data,
        after_data: e.after_data,
      }));
  }
  const rows = (
    await db.query<EntityAuditRow>(
      `SELECT id, occurred_at, actor_id, actor_name, source, action, changed_fields, before_data, after_data
         FROM audit_log
        WHERE entity_type = $1 AND entity_id = $2 AND org_id = $3
        ORDER BY seq DESC
        LIMIT ${limit}`,
      [opts.entityType, opts.entityId, opts.orgId]
    )
  ).rows;
  return rows.map((r) => ({
    ...r,
    occurred_at:
      typeof r.occurred_at === "string"
        ? r.occurred_at
        : new Date(r.occurred_at as unknown as Date).toISOString(),
    changed_fields: Array.isArray(r.changed_fields) ? r.changed_fields : [],
  }));
}

/** Every matching row (CSV export), newest first, capped for safety. */
export async function exportAuditLog(filters: AuditFilters, cap = 50_000) {
  return (await queryAuditLog(filters, 1, cap)).rows;
}

export async function auditFacets(): Promise<AuditFacets> {
  const db = persistenceDb();
  if (!db) {
    const all = memoryEntries();
    const uniq = (xs: (string | null)[]) =>
      Array.from(new Set(xs.filter(Boolean) as string[])).sort();
    return {
      actors: [],
      modules: uniq(all.map((e) => e.module)),
      entityTypes: uniq(all.map((e) => e.entity_type)),
      actions: uniq(all.map((e) => e.action)),
      projectIds: uniq(all.map((e) => e.project_id)),
    };
  }
  const col = async (c: string) =>
    (
      await db.query<{ v: string }>(
        `SELECT DISTINCT ${c} AS v FROM audit_log WHERE ${c} IS NOT NULL ORDER BY 1`
      )
    ).rows.map((r) => r.v);
  const actors = (
    await db.query<{ id: string; label: string }>(
      `SELECT actor_id AS id, max(coalesce(actor_name, actor_email, actor_id)) AS label
         FROM audit_log WHERE actor_id IS NOT NULL GROUP BY actor_id ORDER BY 2`
    )
  ).rows;
  return {
    actors,
    modules: await col("module"),
    entityTypes: await col("entity_type"),
    actions: await col("action"),
    projectIds: await col("project_id"),
  };
}

/**
 * Recomputes the SHA-256 chain over audit_log in seq order and explains each
 * break it finds (documented purges, stale-head forks) — see audit/chain.ts.
 * Memory mode has no audit_log table: an empty, intact report.
 */
export async function verifyAuditLogChain(
  opts: { listBreaks?: boolean } = {}
): Promise<AuditChainReport> {
  const db = persistenceDb();
  if (!db) return new AuditChainVerifier(opts).report();
  return verifyAuditChainDb(db, undefined, opts);
}
