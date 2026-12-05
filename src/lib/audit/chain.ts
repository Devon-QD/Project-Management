import { createHash } from "node:crypto";

import type { Queryable } from "@/lib/persistence/db";

/**
 * Tamper-evident SHA-256 chain over `audit_log`, shared by the writer
 * (persistence/sync.ts) and the verifier (audit/query.ts).
 *
 *   hash = sha256((prev_hash ?? "") + canonicalJson({ id, occurred_at,
 *          actor_id, action, entity_type, entity_id, before_data, after_data }))
 *
 * The writer hashes exactly what Postgres hands back on read: occurred_at as
 * ISO-8601 UTC with milliseconds, before/after_data as their JSON (jsonb)
 * value, missing fields as null. For rows that are already in that form the
 * digest is byte-for-byte the one every earlier release wrote.
 *
 * Every writer extends the one global head: `audit_log_chain_head()` takes a
 * transaction-scoped advisory lock and reads the head row inside it, so
 * concurrent writers (cluster workers, row-by-row retries) serialise instead
 * of each chaining from its own cached head.
 */

/** Transaction advisory lock key for appending to audit_log. */
export const AUDIT_CHAIN_LOCK = 74628321;

export const AUDIT_CHAIN_DDL = `
CREATE OR REPLACE FUNCTION audit_log_chain_head(lock_key bigint) RETURNS text
  LANGUAGE plpgsql AS $$
DECLARE
  org text := current_setting('app.current_org_id', true);
  head text;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'audit_log_chain_head needs READ COMMITTED';
  END IF;
  -- One writer at a time extends the chain; held until COMMIT/ROLLBACK.
  PERFORM pg_advisory_xact_lock(lock_key);
  -- The head is global: read it outside the org_isolation RLS scope.
  PERFORM set_config('app.current_org_id', '', true);
  SELECT hash INTO head FROM audit_log ORDER BY seq DESC LIMIT 1;
  PERFORM set_config('app.current_org_id', coalesce(org, ''), true);
  RETURN head;
END $$;
`;

/**
 * Key-sorted JSON so hashes survive jsonb's key reordering. Otherwise it
 * follows JSON.stringify (toJSON, dropped undefined/function members), so a
 * value hashes the same before and after a jsonb round trip.
 */
export function canonicalJson(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (
    typeof v === "object" &&
    typeof (v as { toJSON?: unknown }).toJSON === "function"
  ) {
    return canonicalJson((v as { toJSON(): unknown }).toJSON());
  }
  if (typeof v === "function" || typeof v === "symbol") return "null";
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (o instanceof Number || o instanceof String || o instanceof Boolean) {
      return JSON.stringify(o);
    }
    return `{${Object.keys(o)
      .filter(
        (k) =>
          o[k] !== undefined &&
          typeof o[k] !== "function" &&
          typeof o[k] !== "symbol"
      )
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v);
}

/** timestamptz as node-pg / PGlite return it here: ISO-8601 UTC, ms. */
export function auditTimestamp(v: unknown): string {
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? String(v) : d.toISOString();
}

export type AuditHashFields = {
  id: string;
  occurred_at: string | Date;
  actor_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  before_data: unknown;
  after_data: unknown;
};

export function hashAudit(prev: string | null, row: AuditHashFields) {
  const fields = {
    id: row.id,
    occurred_at: auditTimestamp(row.occurred_at),
    actor_id: row.actor_id ?? null,
    action: row.action,
    entity_type: row.entity_type,
    entity_id: row.entity_id ?? null,
    before_data: row.before_data ?? null,
    after_data: row.after_data ?? null,
  };
  return createHash("sha256")
    .update(`${prev ?? ""}${canonicalJson(fields)}`)
    .digest("hex");
}

// ---------------------------------------------------------------- writer

export const AUDIT_COLS = [
  "id",
  "occurred_at",
  "org_id",
  "actor_id",
  "actor_name",
  "actor_email",
  "actor_role",
  "source",
  "module",
  "action",
  "event_key",
  "entity_type",
  "entity_id",
  "entity_label",
  "project_id",
  "before_data",
  "after_data",
  "changed_fields",
  "ip",
  "user_agent",
  "session_id",
  "request_id",
  "metadata",
  "prev_hash",
  "hash",
] as const;

export type AuditRowInsert = AuditHashFields & {
  [
    K in Exclude<
      (typeof AUDIT_COLS)[number],
      keyof AuditHashFields | "prev_hash" | "hash"
    >
  ]?: unknown;
};

/** 25 params per row; Postgres allows 65,535 per statement. */
const INSERT_CHUNK = 500;

/**
 * Append rows to audit_log, chained from the current global head. Locks the
 * chain until the caller's transaction ends, so call it inside a transaction
 * and as late in it as possible.
 */
export async function appendAuditRows(
  tx: Queryable,
  rows: readonly AuditRowInsert[]
): Promise<void> {
  if (!rows.length) return;
  const head =
    (
      await tx.query<{ hash: string | null }>(
        "SELECT audit_log_chain_head($1) AS hash",
        [AUDIT_CHAIN_LOCK]
      )
    ).rows[0]?.hash ?? null;
  let prev = head;
  for (let at = 0; at < rows.length; at += INSERT_CHUNK) {
    const vals: unknown[] = [];
    const tuples: string[] = [];
    for (const row of rows.slice(at, at + INSERT_CHUNK)) {
      const occurred_at = auditTimestamp(row.occurred_at);
      const hash = hashAudit(prev, { ...row, occurred_at });
      const full: Record<string, unknown> = {
        ...row,
        occurred_at,
        prev_hash: prev,
        hash,
      };
      const base = vals.length;
      for (const c of AUDIT_COLS) {
        const v = full[c];
        if (c === "before_data" || c === "after_data")
          vals.push(v == null ? null : JSON.stringify(v));
        else if (c === "changed_fields" || c === "metadata")
          vals.push(JSON.stringify(v ?? (c === "metadata" ? {} : [])));
        else vals.push(v ?? null);
      }
      tuples.push(
        `(${AUDIT_COLS.map((_, i) => `$${base + i + 1}`).join(", ")})`
      );
      prev = hash;
    }
    // VALUES rows take seq in list order, so seq order = chain order.
    await tx.query(
      `INSERT INTO audit_log (${AUDIT_COLS.join(", ")}) VALUES ${tuples.join(", ")}`,
      vals
    );
  }
}

// ---------------------------------------------------------------- verifier

export type AuditChainRow = AuditHashFields & {
  seq: number;
  prev_hash: string | null;
  hash: string;
};

/**
 * Kinds of break (forks are only counted, see AuditForkSummary):
 * - content: the stored hash is not the hash of the row's own fields and
 *   prev_hash (the row was changed after it was written).
 * - gap: prev_hash matches no row in the table (rows were removed).
 */
export type AuditChainBreak = {
  kind: "content" | "gap";
  seq: number;
  id: string;
  occurred_at: string;
  /** gap: seq of the previous row still in the table. */
  previous_seq?: number | null;
};

/** An `audit.purge` row and the gaps it accounts for. */
export type AuditPurgeGap = {
  seq: number;
  occurred_at: string;
  from_seq: number;
  to_seq: number;
  from_date: string | null;
  to_date: string | null;
  removed: number | null;
  reason: string | null;
  archive: string | null;
  archive_sha256: string | null;
  full_backup: string | null;
  /** Rows whose predecessor was removed by this purge. */
  gaps: number;
};

export type AuditForkSummary = {
  rows: number;
  first_seq: number;
  last_seq: number;
  first_at: string;
  last_at: string;
};

export type AuditChainStatus = "intact" | "known_breaks" | "broken";

export type AuditChainReport = {
  /** False only when a break has no known explanation (possible tampering). */
  ok: boolean;
  status: AuditChainStatus;
  checked: number;
  first_seq: number | null;
  head_seq: number | null;
  /** Every link and hash checks out from this seq to the head. */
  verified_from_seq: number | null;
  verified_rows: number;
  /** Documented removals (audit.purge rows) and the gaps they explain. */
  purges: AuditPurgeGap[];
  /**
   * Rows whose prev_hash is an older row's hash rather than the previous
   * row's: a writer chained from a stale cached head (the multi-worker bug
   * fixed in 1.4.1). Each still hashes correctly and links to a real row.
   */
  forks: AuditForkSummary | null;
  /** Breaks with no explanation, oldest first (capped). */
  unexplained: AuditChainBreak[];
  unexplained_count: number;
  summary: string;
  /** Every break, by row and by day: only when asked for (`listBreaks`). */
  breaks?: AuditChainBreakList;
};

/**
 * A row whose link or hash does not check out, as the chain check lists it.
 * One entry per row, under its most serious kind:
 * - content: the stored hash is not the hash of the row (changed after it
 *   was written);
 * - missing_predecessor: prev_hash names no row in the table (a gap);
 * - stale_head: prev_hash names an older row, or none, instead of the row
 *   just before it (a writer chained from an out-of-date head).
 */
export type AuditChainBreakKind = "content" | "missing_predecessor" | "stale_head";

export type AuditChainBreakRow = {
  seq: number;
  occurred_at: string;
  action: string;
  kind: AuditChainBreakKind;
  /** The row before it in seq order. */
  previous_seq: number | null;
  /** stale_head: the older row its prev_hash names; null = an empty head. */
  links_to_seq: number | null;
  /** missing_predecessor: the documented purge that removed its predecessor. */
  purge_seq: number | null;
  /** Accounted for by a purge or the stale-head bug; false = investigate. */
  explained: boolean;
};

export type AuditChainBreakDay = {
  /** YYYY-MM-DD, UTC. */
  day: string;
  total: number;
  content: number;
  missing_predecessor: number;
  stale_head: number;
  unexplained: number;
  first_seq: number;
  last_seq: number;
  first_at: string;
  last_at: string;
};

export type AuditChainBreakList = {
  total: number;
  first_at: string | null;
  last_at: string | null;
  days: AuditChainBreakDay[];
  /** Oldest first; at most BREAK_LIST_CAP rows (`total` counts them all). */
  rows: AuditChainBreakRow[];
};

const UNEXPLAINED_CAP = 100;
export const BREAK_LIST_CAP = 1000;

type PurgeRow = Omit<AuditPurgeGap, "gaps">;

function purgeFromRow(row: AuditChainRow): PurgeRow | null {
  const d = row.after_data as Record<string, unknown> | null;
  const from = Number(d?.from_seq);
  const to = Number(d?.to_seq);
  if (!d || !Number.isFinite(from) || !Number.isFinite(to)) return null;
  const str = (k: string) =>
    typeof d[k] === "string" ? (d[k] as string) : null;
  return {
    seq: Number(row.seq),
    occurred_at: auditTimestamp(row.occurred_at),
    from_seq: from,
    to_seq: to,
    from_date: str("from_date"),
    to_date: str("to_date"),
    removed: Number.isFinite(Number(d.removed)) ? Number(d.removed) : null,
    reason: str("reason"),
    archive: str("archive"),
    archive_sha256: str("archive_sha256"),
    full_backup: str("full_backup"),
  };
}

const n = (x: number) => x.toLocaleString("en-US");

/**
 * Streaming verifier: push rows in seq order, then read `report()`.
 * Each row is checked twice: its hash against its own fields + prev_hash
 * (content), and its prev_hash against the previous row's hash (link).
 */
export class AuditChainVerifier {
  private readonly opts: { listBreaks?: boolean };
  constructor(opts: { listBreaks?: boolean } = {}) {
    this.opts = opts;
  }

  private breakRows: Omit<AuditChainBreakRow, "purge_seq" | "explained">[] = [];
  private breakTotal = 0;
  private breakDays = new Map<string, AuditChainBreakDay>();
  /** Gaps listed as missing_predecessor (their own hash checked out). */
  private gapBreaks = new Set<number>();
  private seen = new Map<string, number>();
  private last: { seq: number; hash: string } | null = null;
  private count = 0;
  private firstSeq: number | null = null;
  /** Index into the stream where the unbroken suffix starts. */
  private suffixStart = 0;
  private suffixStartSeq: number | null = null;
  private gaps: AuditChainBreak[] = [];
  private contents: AuditChainBreak[] = [];
  private contentCount = 0;
  private forks: AuditForkSummary | null = null;
  private purges: PurgeRow[] = [];

  push(row: AuditChainRow) {
    const i = this.count++;
    const seq = Number(row.seq);
    this.firstSeq ??= seq;
    const at = auditTimestamp(row.occurred_at);
    const contentOk = hashAudit(row.prev_hash, row) === row.hash;
    const expectedPrev = this.last?.hash ?? null;
    let link: "ok" | "fork" | "gap" = "ok";
    if (row.prev_hash !== expectedPrev) {
      if (row.prev_hash === null || this.seen.has(row.prev_hash)) link = "fork";
      else link = "gap";
    }

    if (!contentOk) {
      this.contentCount++;
      if (this.contents.length < UNEXPLAINED_CAP) {
        this.contents.push({
          kind: "content",
          seq,
          id: row.id,
          occurred_at: at,
        });
      }
      this.suffixStart = i + 1;
      this.suffixStartSeq = null;
    } else if (link !== "ok") {
      this.suffixStart = i;
      this.suffixStartSeq = seq;
    } else if (i === this.suffixStart) {
      this.suffixStartSeq = seq;
    }

    if (link === "fork") {
      const f = this.forks;
      this.forks = f
        ? { ...f, rows: f.rows + 1, last_seq: seq, last_at: at }
        : { rows: 1, first_seq: seq, last_seq: seq, first_at: at, last_at: at };
    } else if (link === "gap") {
      this.gaps.push({
        kind: "gap",
        seq,
        id: row.id,
        occurred_at: at,
        previous_seq: this.last?.seq ?? null,
      });
    }

    if (this.opts.listBreaks && (!contentOk || link !== "ok")) {
      this.noteBreak({
        seq,
        occurred_at: at,
        action: row.action,
        kind: !contentOk
          ? "content"
          : link === "gap"
            ? "missing_predecessor"
            : "stale_head",
        previous_seq: this.last?.seq ?? null,
        links_to_seq:
          contentOk && link === "fork" && row.prev_hash !== null
            ? (this.seen.get(row.prev_hash) ?? null)
            : null,
      });
    }

    if (row.action === "audit.purge" && contentOk) {
      const p = purgeFromRow(row);
      if (p) this.purges.push(p);
    }
    this.seen.set(row.hash, seq);
    this.last = { seq, hash: row.hash };
  }

  private noteBreak(b: Omit<AuditChainBreakRow, "purge_seq" | "explained">) {
    this.breakTotal++;
    if (b.kind === "missing_predecessor") this.gapBreaks.add(b.seq);
    if (this.breakRows.length < BREAK_LIST_CAP) this.breakRows.push(b);
    const key = b.occurred_at.slice(0, 10);
    const d = this.breakDays.get(key);
    if (!d) {
      this.breakDays.set(key, {
        day: key,
        total: 1,
        content: b.kind === "content" ? 1 : 0,
        missing_predecessor: b.kind === "missing_predecessor" ? 1 : 0,
        stale_head: b.kind === "stale_head" ? 1 : 0,
        // Content breaks are never explained; gaps are settled in report().
        unexplained: b.kind === "content" ? 1 : 0,
        first_seq: b.seq,
        last_seq: b.seq,
        first_at: b.occurred_at,
        last_at: b.occurred_at,
      });
      return;
    }
    d.total++;
    d[b.kind]++;
    if (b.kind === "content") d.unexplained++;
    d.last_seq = b.seq;
    if (b.occurred_at < d.first_at) d.first_at = b.occurred_at;
    if (b.occurred_at > d.last_at) d.last_at = b.occurred_at;
  }

  report(): AuditChainReport {
    const purges: AuditPurgeGap[] = this.purges.map((p) => ({ ...p, gaps: 0 }));
    const unexplainedGaps: AuditChainBreak[] = [];
    /** Gap seq → the purge that explains it. */
    const gapPurge = new Map<number, number>();
    for (const g of this.gaps) {
      // A removed row sat somewhere before g; it is accounted for when a
      // purge written after g covers seqs below it.
      const p = purges.find((x) => x.from_seq < g.seq && g.seq < x.seq);
      if (p) {
        p.gaps++;
        gapPurge.set(g.seq, p.seq);
      } else unexplainedGaps.push(g);
    }
    const unexplained = [...this.contents, ...unexplainedGaps]
      .sort((a, b) => a.seq - b.seq)
      .slice(0, UNEXPLAINED_CAP);
    const unexplainedCount = this.contentCount + unexplainedGaps.length;
    const knownBreaks =
      (this.forks?.rows ?? 0) + (this.gaps.length - unexplainedGaps.length);
    const status: AuditChainStatus = unexplainedCount
      ? "broken"
      : knownBreaks
        ? "known_breaks"
        : "intact";
    const verifiedRows = this.count - this.suffixStart;
    const report: AuditChainReport = {
      ok: status !== "broken",
      status,
      checked: this.count,
      first_seq: this.firstSeq,
      head_seq: this.last?.seq ?? null,
      verified_from_seq: verifiedRows > 0 ? this.suffixStartSeq : null,
      verified_rows: verifiedRows,
      purges,
      forks: this.forks,
      unexplained,
      unexplained_count: unexplainedCount,
      summary: "",
    };
    report.summary = summarise(report);
    if (this.opts.listBreaks) report.breaks = this.breakList(gapPurge);
    return report;
  }

  private breakList(gapPurge: Map<number, number>): AuditChainBreakList {
    const days = new Map<string, AuditChainBreakDay>();
    for (const [k, d] of this.breakDays) days.set(k, { ...d });
    for (const g of this.gaps) {
      if (gapPurge.has(g.seq) || !this.gapBreaks.has(g.seq)) continue;
      const d = days.get(g.occurred_at.slice(0, 10));
      if (d) d.unexplained++;
    }
    const rows = this.breakRows.map((b) => {
      const purge_seq =
        b.kind === "missing_predecessor" ? (gapPurge.get(b.seq) ?? null) : null;
      return {
        ...b,
        purge_seq,
        explained:
          b.kind === "stale_head" ||
          (b.kind === "missing_predecessor" && purge_seq !== null),
      };
    });
    const sorted = [...days.values()].sort((a, b) => a.day.localeCompare(b.day));
    return {
      total: this.breakTotal,
      first_at: sorted[0]?.first_at ?? null,
      last_at: sorted.at(-1)?.last_at ?? null,
      days: sorted,
      rows,
    };
  }
}

function summarise(r: AuditChainReport) {
  if (!r.checked) return "Audit log is empty.";
  const span =
    r.verified_from_seq !== null && r.head_seq !== null
      ? `unbroken from #${n(r.verified_from_seq)} to #${n(r.head_seq)} (${n(r.verified_rows)} rows)`
      : "no unbroken run reaches the head";
  if (r.status === "intact")
    return `Chain verified: ${n(r.checked)} rows, ${span}.`;
  const known: string[] = [];
  for (const p of r.purges.filter((x) => x.gaps)) {
    known.push(
      `${n(p.gaps)} gap(s) from the documented purge at #${n(p.seq)}` +
        (p.removed !== null
          ? ` (${n(p.removed)} rows, #${n(p.from_seq)}–#${n(p.to_seq)})`
          : "")
    );
  }
  if (r.forks) {
    known.push(
      `${n(r.forks.rows)} row(s) chained from a stale head (#${n(r.forks.first_seq)}–#${n(r.forks.last_seq)}, multi-worker bug)`
    );
  }
  if (r.status === "known_breaks") {
    return `No tampering found. Chain ${span}; earlier known breaks: ${known.join("; ")}.`;
  }
  const first = r.unexplained[0]!;
  const what =
    first.kind === "content"
      ? "hash does not match row"
      : "predecessor missing";
  return (
    `Chain broken: ${n(r.unexplained_count)} unexplained break(s), first at #${n(first.seq)} (${what}).` +
    (known.length ? ` Also known: ${known.join("; ")}.` : "")
  );
}

/** Verify audit_log in seq order, a page at a time. */
export async function verifyAuditChainDb(
  db: Queryable,
  pageSize = 2000,
  opts: { listBreaks?: boolean } = {}
): Promise<AuditChainReport> {
  const v = new AuditChainVerifier(opts);
  let after = Number.MIN_SAFE_INTEGER;
  for (;;) {
    const { rows } = await db.query<AuditChainRow>(
      `SELECT seq, id, occurred_at, actor_id, action, entity_type, entity_id,
              before_data, after_data, prev_hash, hash
         FROM audit_log WHERE seq > $1 ORDER BY seq LIMIT $2`,
      [after, pageSize]
    );
    for (const r of rows) v.push(r);
    if (rows.length < pageSize) break;
    after = Number(rows.at(-1)!.seq);
  }
  return v.report();
}
