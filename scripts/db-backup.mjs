#!/usr/bin/env node
/**
 * npm run db:backup — snapshot every PM-TU table.
 *
 * - Server running on the PGlite data dir: asks it (token-guarded loopback
 *   endpoint) to write the backup, since only one process may open PGlite.
 * - Server stopped: opens PGlite directly.
 * - DATABASE_URL set: JSON export over pg (+ pg_dump when installed).
 *
 * Output: backups/pm-tu-<timestamp>.json (+ .tar.gz for PGlite, .sql for pg_dump).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const dataDir = path.resolve(
  process.env.PM_TU_DATA_DIR ?? path.join(root, ".data")
);
const backupDir = path.resolve(
  process.env.PM_TU_BACKUP_DIR ?? path.join(root, "backups")
);
const port = process.env.PM_TU_PORT ?? process.env.PORT ?? "3000";
const stamp = new Date().toISOString().replace(/[:.]/g, "-").replace("Z", "");
const base = path.join(backupDir, `pm-tu-${stamp}`);

async function dumpTables(query, describe) {
  const tables = (
    await query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name"
    )
  ).map((r) => r.table_name);
  const out = {};
  for (const t of tables) out[t] = await query(`SELECT * FROM "${t}"`);
  fs.writeFileSync(
    `${base}.json`,
    JSON.stringify(
      { created_at: new Date().toISOString(), source: describe, tables: out },
      null,
      1
    )
  );
  return `${base}.json`;
}

function serverPid() {
  try {
    const pid = Number(
      fs.readFileSync(path.join(dataDir, "server.pid"), "utf8").trim()
    );
    process.kill(pid, 0);
    return pid;
  } catch {
    return null;
  }
}

async function main() {
  fs.mkdirSync(backupDir, { recursive: true });

  if (process.env.DATABASE_URL) {
    const files = [];
    try {
      execFileSync(
        "pg_dump",
        ["--no-owner", "-f", `${base}.sql`, process.env.DATABASE_URL],
        {
          stdio: "inherit",
        }
      );
      files.push(`${base}.sql`);
    } catch {
      console.warn("pg_dump unavailable — JSON export only");
    }
    const pg = (await import("pg")).default;
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    files.push(
      await dumpTables(async (sql) => (await pool.query(sql)).rows, "postgres")
    );
    await pool.end();
    return files;
  }

  const pid = serverPid();
  if (pid) {
    const token = fs.readFileSync(path.join(dataDir, "backup.token"), "utf8");
    const res = await fetch(`http://127.0.0.1:${port}/api/internal/db-backup`, {
      method: "POST",
      headers: { "x-backup-token": token },
    });
    if (!res.ok)
      throw new Error(
        `server backup failed: ${res.status} ${await res.text()}`
      );
    return (await res.json()).files;
  }

  const pgliteDir = path.join(dataDir, "pglite");
  if (!fs.existsSync(pgliteDir)) throw new Error(`no database at ${pgliteDir}`);
  const { PGlite } = await import("@electric-sql/pglite");
  const db = new PGlite(pgliteDir);
  await db.waitReady;
  const files = [
    await dumpTables(
      async (sql) => (await db.query(sql)).rows,
      `PGlite ${pgliteDir}`
    ),
  ];
  const blob = await db.dumpDataDir("gzip");
  fs.writeFileSync(`${base}.tar.gz`, Buffer.from(await blob.arrayBuffer()));
  files.push(`${base}.tar.gz`);
  await db.close();
  return files;
}

main()
  .then((files) => {
    for (const f of files) console.log(`backup: ${f}`);
  })
  .catch((err) => {
    console.error(err.message ?? err);
    process.exit(1);
  });
