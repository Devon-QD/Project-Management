import { timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { NextResponse } from "next/server";

import { dataDir } from "@/lib/persistence/db";
import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import {
  DIGEST_COLLECTIONS,
  runNotificationDigest,
} from "@/modules/notifications/digest";

export const dynamic = "force-dynamic";

/**
 * Notification digest email (1.54.0), idempotent per person per day.
 * Called by the local timer (boot.ts) from 07:00 AST when Inngest is not
 * running. Auth: the per-boot secret in <dataDir>/backup.token (0600), as
 * the overdue digest.
 */
export async function POST(request: Request) {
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
  // Another worker may have written a notice or a setting since this one last read.
  await reloadSqlCollections(new Set(DIGEST_COLLECTIONS), { force: true });
  const result = await runNotificationDigest();
  await flushPersistence(null);
  return NextResponse.json(result);
}
