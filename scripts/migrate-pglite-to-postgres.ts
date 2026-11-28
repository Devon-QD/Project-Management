/**
 * Copy live PGlite rows into Docker Postgres.
 * Refuses while the app holds .data/server.pid. Never wipes .data.
 *
 *   DATABASE_URL=... npx tsx scripts/migrate-pglite-to-postgres.ts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { PGlite, types as pgliteTypes } from "@electric-sql/pglite";
import pg from "pg";

import type { Db, Queryable } from "../src/lib/persistence/db";
import { ensureSchema } from "../src/lib/persistence/sync";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.resolve(process.env.PM_TU_DATA_DIR ?? path.join(root, ".data"));
const pgliteDir = path.join(dataDir, "pglite");

function pidAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function loadPostgresUrl() {
  if (process.env.DATABASE_URL?.trim()) return process.env.DATABASE_URL.trim();
  const envFile = path.join(root, ".env.postgres");
  if (!fs.existsSync(envFile)) {
    throw new Error("DATABASE_URL missing and .env.postgres not found");
  }
  for (const line of fs.readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^DATABASE_URL=(.*)$/);
    if (m) return m[1]!.trim();
  }
  throw new Error("DATABASE_URL not set in .env.postgres");
}

function asPgDb(pool: pg.Pool): Db {
  const { types } = pg;
  types.setTypeParser(1082, (v: string) => v);
  types.setTypeParser(1184, (v: string) => new Date(v).toISOString());
  types.setTypeParser(20, (v: string) => Number(v));
  types.setTypeParser(701, (v: string) => Number(v));
  return {
    kind: "pg",
    describe: "migrate-pg",
    query: async <T>(sql: string, params?: unknown[]) => {
      const res = await pool.query(sql, params as unknown[]);
      return { rows: res.rows as T[] };
    },
    exec: async (sql) => {
      await pool.query(sql);
    },
    transaction: async (fn) => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const out = await fn({
          query: async <T>(sql: string, params?: unknown[]) => {
            const res = await client.query(sql, params as unknown[]);
            return { rows: res.rows as T[] };
          },
        });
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
        const q = {
          query: async <T>(sql: string, params?: unknown[]) => {
            const res = await client.query(sql, params as unknown[]);
            return { rows: res.rows as T[] };
          },
          exec: async (sql: string) => {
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

type Col = {
  column_name: string;
  data_type: string;
  udt_name: string;
  is_identity: string;
  identity_generation: string | null;
};

function q(id: string) {
  return `"${id.replace(/"/g, '""')}"`;
}

function pgTypeFromSource(col: Col) {
  const t = (col.data_type || col.udt_name || "text").toLowerCase();
  if (t.includes("json")) return "jsonb";
  if (t.includes("boolean") || t === "bool") return "boolean";
  if (t === "date") return "date";
  if (t.includes("timestamp")) return "timestamptz";
  if (t === "bigint" || t === "int8") return "bigint";
  if (t === "integer" || t === "int" || t === "int4") return "integer";
  if (t.includes("double") || t === "float8" || t === "real" || t === "numeric")
    return "double precision";
  return "text";
}

function coerce(value: unknown, pgType: string): unknown {
  if (value === undefined || value === null) return null;
  if (pgType === "jsonb") {
    // Always send a JSON string. JS arrays otherwise go out as PG array literals
    // ("invalid input syntax for type json").
    if (value === "" ) return null;
    if (typeof value === "string") {
      try {
        JSON.parse(value);
        return value;
      } catch {
        return JSON.stringify(value);
      }
    }
    return JSON.stringify(value);
  }
  if (pgType === "boolean") {
    if (typeof value === "boolean") return value;
    if (value === "t" || value === "true" || value === 1 || value === "1") return true;
    if (value === "f" || value === "false" || value === 0 || value === "0") return false;
    return Boolean(value);
  }
  if (pgType === "timestamptz") {
    if (value instanceof Date) return value.toISOString();
    const t = Date.parse(String(value));
    return Number.isFinite(t) ? new Date(t).toISOString() : String(value);
  }
  if (pgType === "date") {
    const str = String(value);
    return /^\d{4}-\d{2}-\d{2}/.test(str) ? str.slice(0, 10) : str;
  }
  if (pgType === "integer" || pgType === "bigint") {
    const n = Number(value);
    return Number.isFinite(n) ? Math.round(n) : null;
  }
  if (pgType === "double precision") {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  if (typeof value === "object") return JSON.stringify(value);
  return value;
}

async function listTables(query: Queryable["query"]) {
  const { rows } = await query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
     ORDER BY table_name`
  );
  return rows.map((r) => r.table_name);
}

async function columnsOf(query: Queryable["query"], table: string) {
  const { rows } = await query<Col>(
    `SELECT column_name, data_type, udt_name, is_identity, identity_generation
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1
     ORDER BY ordinal_position`,
    [table]
  );
  return rows;
}

async function pkOf(query: Queryable["query"], table: string) {
  const { rows } = await query<{ column_name: string }>(
    `SELECT kcu.column_name
     FROM information_schema.table_constraints tc
     JOIN information_schema.key_column_usage kcu
       ON kcu.constraint_name = tc.constraint_name
      AND kcu.table_schema = tc.table_schema
     WHERE tc.table_schema = 'public'
       AND tc.table_name = $1
       AND tc.constraint_type = 'PRIMARY KEY'
     ORDER BY kcu.ordinal_position`,
    [table]
  );
  return rows.map((r) => r.column_name);
}

async function main() {
  const lockPath = path.join(dataDir, "server.pid");
  if (fs.existsSync(lockPath)) {
    const pid = Number(fs.readFileSync(lockPath, "utf8").trim());
    if (pid && pidAlive(pid)) {
      throw new Error(
        `PM-TU server PID ${pid} still holds ${dataDir}. Stop it before migrating.`
      );
    }
  }
  if (!fs.existsSync(pgliteDir)) {
    throw new Error(`no PGlite data at ${pgliteDir}`);
  }

  const url = loadPostgresUrl();
  console.log(`source: PGlite ${pgliteDir}`);
  console.log(`dest:   ${new URL(url).host}${new URL(url).pathname}`);

  const src = new PGlite(pgliteDir, {
    parsers: {
      [pgliteTypes.DATE]: (v: string) => v,
      [pgliteTypes.TIMESTAMPTZ]: (v: string) => new Date(v).toISOString(),
      [pgliteTypes.INT8]: (v: string) => Number(v),
    },
  });
  await src.waitReady;
  const srcQuery: Queryable["query"] = async <T>(sql: string, params?: unknown[]) => {
    const res = await src.query<T>(sql, params);
    return { rows: res.rows };
  };

  const pool = new pg.Pool({ connectionString: url, max: 4 });
  const dest = asPgDb(pool);
  try {
    await dest.query("SELECT 1");
  } catch (err) {
    await src.close();
    await pool.end();
    throw new Error(
      `Docker Postgres is not reachable at ${url}: ${(err as Error).message}`
    );
  }

  console.log("applying schema…");
  await ensureSchema(dest);

  const srcTables = await listTables(srcQuery);
  const destTables = new Set(await listTables(dest.query));
  const created: string[] = [];
  for (const table of srcTables) {
    if (destTables.has(table)) continue;
    const cols = await columnsOf(srcQuery, table);
    if (!cols.length) {
      await src.close();
      await dest.close();
      throw new Error(`PGlite table ${table} has no columns; refusing empty invent`);
    }
    const pk = await pkOf(srcQuery, table);
    const colSql = cols.map(
      (c) => `${q(c.column_name)} ${pgTypeFromSource(c)}`
    );
    const pkSql = pk.length
      ? `, PRIMARY KEY (${pk.map(q).join(", ")})`
      : "";
    await dest.exec(
      `CREATE TABLE IF NOT EXISTS ${q(table)} (${colSql.join(", ")}${pkSql})`
    );
    destTables.add(table);
    created.push(table);
    console.log(`created leftover table ${table} (${cols.length} cols)`);
  }

  const destCount = (
    await dest.query<{ n: string }>("SELECT count(*)::text AS n FROM projects")
  ).rows[0]?.n;
  if (destCount && Number(destCount) > 0 && process.argv[2] !== "--force") {
    await src.close();
    await dest.close();
    throw new Error(
      `Postgres already has ${destCount} projects. Re-run with --force to replace (source PGlite is kept).`
    );
  }

  console.log("copying rows (replica role, FKs deferred)…");
  const client = await pool.connect();
  const mismatches: string[] = [];
  try {
    await client.query("BEGIN");
    await client.query("SET CONSTRAINTS ALL DEFERRED");
    await client.query("SET session_replication_role = replica");
    if (process.argv[2] === "--force") {
      for (const table of srcTables) {
        await client.query(`TRUNCATE TABLE ${q(table)} CASCADE`);
      }
    }
    for (const table of srcTables) {
      const destCols = await columnsOf(async (sql, params) => {
        const res = await client.query(sql, params as unknown[]);
        return { rows: res.rows };
      }, table);
      const srcRows = (await src.query(`SELECT * FROM ${q(table)}`)).rows as Record<
        string,
        unknown
      >[];
      const destNames = new Set(destCols.map((c) => c.column_name));
      const extra = Object.keys(srcRows[0] ?? {}).filter((k) => !destNames.has(k));
      if (extra.length) {
        mismatches.push(
          `${table}: source columns not in dest (${extra.join(", ")})`
        );
        continue;
      }
      const insertCols = destCols.filter((c) =>
        srcRows.length ? Object.prototype.hasOwnProperty.call(srcRows[0], c.column_name) || srcRows.some((r) => r[c.column_name] !== undefined) : true
      );
      // Always insert dest columns that exist on the source row objects.
      const cols = destCols.filter((c) =>
        srcRows.length === 0
          ? false
          : srcRows.some((r) => r[c.column_name] !== undefined)
      );
      if (srcRows.length && !cols.length) {
        mismatches.push(`${table}: no overlapping columns`);
        continue;
      }
      const hasIdentity = cols.some(
        (c) => c.is_identity === "YES" && c.identity_generation === "ALWAYS"
      );
      const override = hasIdentity ? " OVERRIDING SYSTEM VALUE" : "";
      const typesByName = new Map(
        destCols.map((c) => [c.column_name, pgTypeFromSource(c)])
      );
      const batch = 80;
      try {
        for (let i = 0; i < srcRows.length; i += batch) {
          const chunk = srcRows.slice(i, i + batch);
          const colList = cols.map((c) => q(c.column_name)).join(", ");
          const values: unknown[] = [];
          const tuples = chunk.map((row, ri) => {
            const placeholders = cols.map((c, ci) => {
              values.push(coerce(row[c.column_name], typesByName.get(c.column_name)!));
              return `$${ri * cols.length + ci + 1}`;
            });
            return `(${placeholders.join(", ")})`;
          });
          await client.query(
            `INSERT INTO ${q(table)} (${colList})${override} VALUES ${tuples.join(", ")}`,
            values
          );
        }
      } catch (err) {
        mismatches.push(`${table}: ${(err as Error).message}`);
        continue;
      }
      const destN = (
        await client.query(`SELECT count(*)::int AS n FROM ${q(table)}`)
      ).rows[0] as { n: number };
      if (Number(destN.n) !== srcRows.length) {
        mismatches.push(
          `${table}: source ${srcRows.length} → dest ${destN.n}`
        );
      } else {
        console.log(`  ${String(srcRows.length).padStart(5)}  ${table}`);
      }
      void insertCols;
    }
    if (mismatches.length) {
      await client.query("ROLLBACK");
      throw new Error(
        `Migration stopped; no dest commit.\n${mismatches.join("\n")}`
      );
    }
    await client.query("SET session_replication_role = origin");
    const seq = await client.query<{ seq: string }>(
      `SELECT pg_get_serial_sequence('audit_log', 'seq') AS seq`
    );
    if (seq.rows[0]?.seq) {
      await client.query(
        `SELECT setval($1::regclass, COALESCE((SELECT MAX(seq) FROM audit_log), 1))`,
        [seq.rows[0].seq]
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  const projects = (
    await dest.query<{ n: number }>("SELECT count(*)::int AS n FROM projects")
  ).rows[0]?.n;
  const users = (
    await dest.query<{ n: number }>("SELECT count(*)::int AS n FROM users")
  ).rows[0]?.n;
  const tasks = (
    await dest.query<{ n: number }>("SELECT count(*)::int AS n FROM tasks")
  ).rows[0]?.n;
  console.log(
    `ok: ${srcTables.length} tables, ${projects} projects, ${users} users, ${tasks} tasks` +
      (created.length ? `; leftover created: ${created.join(", ")}` : "")
  );
  console.log("PGlite .data kept. Point next start at DATABASE_URL.");
  await src.close();
  await dest.close();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
