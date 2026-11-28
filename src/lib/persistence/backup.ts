import fs from "node:fs";
import path from "node:path";

import { dataDir, type Db } from "@/lib/persistence/db";

export function backupDir() {
  return path.resolve(
    process.env.PM_TU_BACKUP_DIR ?? path.join(process.cwd(), "backups")
  );
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, "-").replace("Z", "");
}

/** Writes <stamp>.json (every public table) and, on PGlite, <stamp>.tar.gz. */
export async function writeBackup(db: Db): Promise<string[]> {
  const dir = backupDir();
  fs.mkdirSync(dir, { recursive: true });
  const base = path.join(dir, `pm-tu-${stamp()}`);
  const tables = (
    await db.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name"
    )
  ).rows.map((r) => r.table_name);
  const dump: Record<string, unknown[]> = {};
  for (const t of tables) {
    dump[t] = (await db.query(`SELECT * FROM "${t}"`)).rows;
  }
  const written: string[] = [];
  fs.writeFileSync(
    `${base}.json`,
    JSON.stringify(
      {
        created_at: new Date().toISOString(),
        source: db.describe,
        tables: dump,
      },
      null,
      1
    )
  );
  written.push(`${base}.json`);
  if (db.dumpDataDir) {
    const blob = await db.dumpDataDir();
    fs.writeFileSync(`${base}.tar.gz`, Buffer.from(await blob.arrayBuffer()));
    written.push(`${base}.tar.gz`);
  }
  // Uploaded file bytes live outside the DB (see lib/files/store.ts).
  const files = path.join(dataDir(), "files");
  if (fs.existsSync(files)) {
    fs.cpSync(files, `${base}-files`, { recursive: true });
    written.push(`${base}-files/`);
  }
  return written;
}
