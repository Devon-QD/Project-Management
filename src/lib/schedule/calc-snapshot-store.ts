/**
 * Postgres tier for calculated schedule snapshots (calc-cache.ts).
 *
 * One row per project and kind: the latest snapshot, its input digest and
 * engine version (together, its version), when and how long it took, and
 * the result as jsonb. A row whose digest no longer matches the project's
 * inputs is stale and is replaced by the next calculation; rows are never
 * read as current without that check.
 *
 * The table is created on first use (no boot migration needed) and carries
 * `org_id` under the same `org_isolation` row-level security policy boot
 * gives every tenant table (`applyOrgRls`). Boot may have run before the
 * table existed, so the store applies that policy to this table itself
 * when it creates it. Snapshots are derived data: dropping the table loses
 * nothing but time.
 *
 * Postgres was enough here (Phase 7 asked whether more infrastructure is
 * needed): a 5,000-task load summary is a ~2 MB row read in one indexed
 * lookup, against 120–500 ms of calculation, and the advisory lock already
 * gives cross-worker single-flight. No cache server is added.
 */
import type { Db, Queryable } from "@/lib/persistence/db";
import type { Snapshot, SnapshotStore } from "@/lib/schedule/calc-cache";

/**
 * Largest snapshot written to Postgres (JSON characters). Measured on
 * Postgres 16: a 2 MB load summary reads back in ~40 ms (against ~140 ms to
 * recalculate), but a 7.8 MB one takes ~200 ms (slower than recalculating)
 * and a 25 MB row crashed a 512 MB server while it parsed the jsonb.
 * Bigger results stay in worker memory only.
 */
export const MAX_STORED_SNAPSHOT_CHARS = 8 * 1024 * 1024;

export const CALC_SNAPSHOTS_DDL = `
CREATE TABLE IF NOT EXISTS schedule_calc_snapshots (
  project_id text NOT NULL,
  kind text NOT NULL,
  org_id text,
  digest text NOT NULL,
  engine integer NOT NULL,
  computed_at timestamptz NOT NULL DEFAULT now(),
  compute_ms real NOT NULL,
  bytes integer NOT NULL,
  payload jsonb NOT NULL,
  PRIMARY KEY (project_id, kind)
);
`;

type Row = {
  digest: string;
  engine: number;
  computed_at: string | Date;
  compute_ms: number;
  payload: unknown;
};

const READY = Symbol.for("pm-tu.calc-snapshots.ready");
type ReadyGlobal = typeof globalThis & { [READY]?: WeakMap<Db, Promise<void>> };

function ensureTable(db: Db): Promise<void> {
  const g = globalThis as ReadyGlobal;
  const map = (g[READY] ??= new WeakMap());
  let ready = map.get(db);
  if (!ready) {
    ready = db
      .runExclusive(async (cx) => {
        await cx.exec(CALC_SNAPSHOTS_DDL);
        await protectTable(cx, db.kind === "pg");
      })
      .catch((err) => {
        map.delete(db);
        throw err;
      });
    map.set(db, ready);
  }
  return ready;
}

/**
 * The boot-time org policy (`applyOrgRls`: enable, force on Postgres, and
 * `org_isolation`) on this table only, when it is missing. Touches nothing
 * else, and does nothing once the table is protected. Without
 * `current_org_id()` (a database boot never prepared) there is no tenancy
 * to apply.
 */
async function protectTable(cx: Queryable, force: boolean) {
  const res = await cx.query<{ rls: boolean; forced: boolean; policy: boolean; fn: boolean }>(
    `SELECT c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
            EXISTS (SELECT 1 FROM pg_policies p
                     WHERE p.tablename = 'schedule_calc_snapshots' AND p.policyname = 'org_isolation') AS policy,
            to_regprocedure('current_org_id()') IS NOT NULL AS fn
       FROM pg_class c
      WHERE c.relname = 'schedule_calc_snapshots' AND c.relkind = 'r'
        AND c.relnamespace = 'public'::regnamespace`
  );
  const s = res.rows[0];
  if (!s || !s.fn) return;
  if (!s.rls) await cx.query("ALTER TABLE schedule_calc_snapshots ENABLE ROW LEVEL SECURITY");
  if (force && !s.forced) await cx.query("ALTER TABLE schedule_calc_snapshots FORCE ROW LEVEL SECURITY");
  if (!s.policy) {
    await cx.query(`
      CREATE POLICY org_isolation ON schedule_calc_snapshots
      USING (current_org_id() IS NULL OR org_id IS NULL OR org_id = current_org_id())
      WITH CHECK (current_org_id() IS NULL OR org_id IS NULL OR org_id = current_org_id())`);
  }
}

/** A store on this database; `orgOf` names a project's org for the row. */
export function pgSnapshotStore(db: Db, orgOf?: (projectId: string) => string | null): SnapshotStore {
  return {
    async read(projectId, kind) {
      await ensureTable(db);
      const res = await db.query<Row>(
        `SELECT digest, engine, computed_at, compute_ms, payload
           FROM schedule_calc_snapshots WHERE project_id = $1 AND kind = $2`,
        [projectId, kind]
      );
      const row = res.rows[0];
      if (!row) return null;
      return {
        projectId,
        kind,
        digest: row.digest,
        engine: Number(row.engine),
        computedAt: new Date(row.computed_at).toISOString(),
        ms: Number(row.compute_ms),
        value: typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload,
      };
    },
    async write(s: Snapshot) {
      const payload = JSON.stringify(s.value);
      if (payload === undefined || payload.length > MAX_STORED_SNAPSHOT_CHARS) return;
      await ensureTable(db);
      await db.query(
        `INSERT INTO schedule_calc_snapshots
           (project_id, kind, org_id, digest, engine, computed_at, compute_ms, bytes, payload)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
         ON CONFLICT (project_id, kind) DO UPDATE SET
           org_id = EXCLUDED.org_id, digest = EXCLUDED.digest, engine = EXCLUDED.engine,
           computed_at = EXCLUDED.computed_at, compute_ms = EXCLUDED.compute_ms,
           bytes = EXCLUDED.bytes, payload = EXCLUDED.payload`,
        [s.projectId, s.kind, orgOf?.(s.projectId) ?? null, s.digest, s.engine, s.computedAt, s.ms, payload.length, payload]
      );
    },
    async exclusive(projectId, kind, fn) {
      await ensureTable(db);
      // PGlite is one process on one connection: nothing to exclude, and a
      // transaction there would block `fn`'s own reads.
      if (db.kind !== "pg") return { ran: true as const, value: await fn() };
      // A transaction-scoped try-lock: never blocks a pool client waiting.
      return db.transaction(async (tx) => {
        const got = await tx.query<{ ok: boolean }>(
          "SELECT pg_try_advisory_xact_lock(hashtext('schedule_calc_snapshots'), hashtext($1)) AS ok",
          [`${projectId}\u0000${kind}`]
        );
        if (!got.rows[0]?.ok) return { ran: false as const };
        return { ran: true as const, value: await fn() };
      });
    },
  };
}

/** Drop a project's snapshots (project deleted or purged). */
export async function deleteProjectSnapshots(db: Db, projectId: string) {
  await ensureTable(db);
  await db.query("DELETE FROM schedule_calc_snapshots WHERE project_id = $1", [projectId]);
}
