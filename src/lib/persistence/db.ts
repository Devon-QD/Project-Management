import fs from "node:fs";
import path from "node:path";

import { hardwareLimits } from "@/lib/persistence/hardware";

/**
 * DATA_BACKEND:
 * - postgres (default): durable. DATABASE_URL → node-postgres (Docker / LAN).
 *   Otherwise PGlite under PM_TU_DATA_DIR (default <repo>/.data/pglite) —
 *   tests and solo-dev only. PM_TU_REQUIRE_PG=1 refuses that fallback.
 * - dual: alias of postgres (kept for Phase F env compatibility).
 * - memory: no DB — every restart starts from demo seed (tests / throwaway).
 */
export type DataBackend = "memory" | "postgres";

export function getDataBackend(): DataBackend {
  const raw = (process.env.DATA_BACKEND ?? "postgres").trim().toLowerCase();
  return raw === "memory" ? "memory" : "postgres";
}

export function dataDir() {
  return path.resolve(
    process.env.PM_TU_DATA_DIR ?? path.join(process.cwd(), ".data")
  );
}

export type Queryable = {
  query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[]
  ): Promise<{ rows: T[] }>;
};

export type Exclusive = Queryable & {
  exec(sql: string): Promise<void>;
};

export type TxOpts = { orgId?: string | null };

export type Db = Queryable & {
  kind: "pglite" | "pg";
  exec(sql: string): Promise<void>;
  transaction<T>(
    fn: (tx: Queryable) => Promise<T>,
    opts?: TxOpts
  ): Promise<T>;
  /** Hold one client + session advisory lock (cluster-safe DDL). */
  runExclusive<T>(fn: (q: Exclusive) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  describe: string;
  poolMax?: number;
  rls?: boolean;
  /** PGlite only: gzipped tarball of the data dir (restorable via loadDataDir). */
  dumpDataDir?: () => Promise<Blob>;
};

export function pgPoolMax() {
  const n = Number(process.env.PM_TU_PG_POOL_MAX);
  if (Number.isFinite(n) && n >= 1) return Math.floor(n);
  return hardwareLimits().poolMax;
}

const DB_KEY = Symbol.for("pm-tu.db");

type DbGlobal = typeof globalThis & { [DB_KEY]?: Promise<Db> };

function pidAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** One process per PGlite data dir — a second opener would corrupt it. */
function acquireDirLock(dir: string) {
  fs.mkdirSync(dir, { recursive: true });
  const lockPath = path.join(dir, "server.pid");
  if (fs.existsSync(lockPath)) {
    const pid = Number(fs.readFileSync(lockPath, "utf8").trim());
    if (pid && pid !== process.pid && pidAlive(pid)) {
      throw new Error(
        `EdgeProjects data dir ${dir} is in use by PID ${pid}. Stop it before starting another server.`
      );
    }
  }
  fs.writeFileSync(lockPath, String(process.pid));
  const release = () => {
    try {
      if (fs.readFileSync(lockPath, "utf8").trim() === String(process.pid)) {
        fs.unlinkSync(lockPath);
      }
    } catch {
      // already gone
    }
  };
  process.once("exit", release);
}

async function openPglite(): Promise<Db> {
  const { PGlite, types } = await import("@electric-sql/pglite");
  const root = dataDir();
  acquireDirLock(root);
  const dir = path.join(root, "pglite");
  const db = new PGlite(dir, {
    parsers: {
      [types.DATE]: (v: string) => v,
      [types.TIMESTAMPTZ]: (v: string) => new Date(v).toISOString(),
      [types.INT8]: (v: string) => Number(v),
    },
  });
  await db.waitReady;
  return {
    kind: "pglite",
    describe: `PGlite ${dir}`,
    query: async <T>(sql: string, params?: unknown[]) => {
      const res = await db.query<T>(sql, params);
      return { rows: res.rows };
    },
    exec: async (sql) => {
      await db.exec(sql);
    },
    transaction: (fn, opts) =>
      db.transaction(async (tx) => {
        const q: Queryable = {
          query: async <T>(sql: string, params?: unknown[]) => {
            const res = await tx.query<T>(sql, params);
            return { rows: res.rows };
          },
        };
        if (opts?.orgId) {
          await q.query("SELECT set_config('app.current_org_id', $1, true)", [
            opts.orgId,
          ]);
        }
        return fn(q);
      }),
    runExclusive: async (fn) => {
      const q: Exclusive = {
        query: async <T>(sql: string, params?: unknown[]) => {
          const res = await db.query<T>(sql, params);
          return { rows: res.rows };
        },
        exec: async (sql) => {
          await db.exec(sql);
        },
      };
      return fn(q);
    },
    close: () => db.close(),
    dumpDataDir: () => db.dumpDataDir("gzip"),
  };
}

async function openPg(url: string): Promise<Db> {
  const pg = await import("pg");
  const { Pool, types } = pg.default ?? pg;
  types.setTypeParser(1082, (v: string) => v);
  types.setTypeParser(1184, (v: string) => new Date(v).toISOString());
  types.setTypeParser(20, (v: string) => Number(v));
  types.setTypeParser(701, (v: string) => Number(v));
  const poolMax = pgPoolMax();
  const pool = new Pool({ connectionString: url, max: poolMax });
  return {
    kind: "pg",
    describe: `Postgres ${new URL(url).host} (pool ${poolMax})`,
    poolMax,
    query: async <T>(sql: string, params?: unknown[]) => {
      const res = await pool.query(sql, params as unknown[]);
      return { rows: res.rows as T[] };
    },
    exec: async (sql) => {
      await pool.query(sql);
    },
    transaction: async (fn, opts) => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const tx: Queryable = {
          query: async <T>(sql: string, params?: unknown[]) => {
            const res = await client.query(sql, params as unknown[]);
            return { rows: res.rows as T[] };
          },
        };
        if (opts?.orgId) {
          await tx.query("SELECT set_config('app.current_org_id', $1, true)", [
            opts.orgId,
          ]);
        }
        const out = await fn(tx);
        await client.query("COMMIT");
        return out;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    runExclusive: async (fn) => {
      const client = await pool.connect();
      try {
        await client.query("SELECT pg_advisory_lock(74628301)");
        const q: Exclusive = {
          query: async <T>(sql: string, params?: unknown[]) => {
            const res = await client.query(sql, params as unknown[]);
            return { rows: res.rows as T[] };
          },
          exec: async (sql) => {
            await client.query(sql);
          },
        };
        return await fn(q);
      } finally {
        await client.query("SELECT pg_advisory_unlock(74628301)").catch(() => {});
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

export function getDb(): Promise<Db> {
  const g = globalThis as DbGlobal;
  if (!g[DB_KEY]) {
    const url = process.env.DATABASE_URL?.trim();
    if (!url && process.env.PM_TU_REQUIRE_PG === "1") {
      throw new Error(
        "PM_TU_REQUIRE_PG=1 requires DATABASE_URL (Docker Postgres). PGlite fallback is off."
      );
    }
    g[DB_KEY] = url ? openPg(url) : openPglite();
    g[DB_KEY]!.catch(() => {
      delete g[DB_KEY];
    });
  }
  return g[DB_KEY]!;
}
