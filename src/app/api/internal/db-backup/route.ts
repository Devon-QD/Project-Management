import { timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { NextResponse } from "next/server";

import { writeBackup } from "@/lib/persistence/backup";
import { dataDir } from "@/lib/persistence/db";
import { flushPersistence, persistenceDb } from "@/lib/persistence/sync";

export const dynamic = "force-dynamic";

/**
 * Online backup for `npm run db:backup` while the server holds the PGlite
 * data dir. Auth: the per-boot secret in <dataDir>/backup.token (0600).
 */
export async function POST(request: Request) {
  const db = persistenceDb();
  if (!db) {
    return NextResponse.json(
      { error: "persistence disabled" },
      { status: 503 }
    );
  }
  let expected: Buffer;
  try {
    expected = fs.readFileSync(path.join(dataDir(), "backup.token"));
  } catch {
    return NextResponse.json({ error: "no token" }, { status: 403 });
  }
  const given = Buffer.from(request.headers.get("x-backup-token") ?? "");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  await flushPersistence(null);
  const files = await writeBackup(db);
  return NextResponse.json({ files });
}
