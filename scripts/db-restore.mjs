#!/usr/bin/env node
/**
 * npm run db:restore -- backups/pm-tu-<stamp>.tar.gz
 *
 * Restores a PGlite backup into .data/pglite. Refuses while the server is
 * running; the current data dir is kept as .data/pglite.pre-restore-<stamp>.
 */
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const dataDir = path.resolve(
  process.env.PM_TU_DATA_DIR ?? path.join(root, ".data")
);
const file = process.argv[2];

if (!file || !file.endsWith(".tar.gz")) {
  console.error("usage: npm run db:restore -- <backup.tar.gz>");
  process.exit(1);
}

try {
  const pid = Number(
    fs.readFileSync(path.join(dataDir, "server.pid"), "utf8").trim()
  );
  process.kill(pid, 0);
  console.error(
    `PM-TU server (PID ${pid}) is using ${dataDir}; stop it first.`
  );
  process.exit(1);
} catch {
  // not running
}

const target = path.join(dataDir, "pglite");
if (fs.existsSync(target)) {
  const keep = `${target}.pre-restore-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  fs.renameSync(target, keep);
  console.log(`previous data kept at ${keep}`);
}

const { PGlite } = await import("@electric-sql/pglite");
const blob = new Blob([fs.readFileSync(path.resolve(file))]);
const db = new PGlite(target, { loadDataDir: blob });
await db.waitReady;
const { rows } = await db.query("SELECT count(*)::int AS n FROM projects");
await db.close();
console.log(`restored ${file} → ${target} (${rows[0]?.n ?? 0} projects)`);
