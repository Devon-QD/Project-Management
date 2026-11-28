import { timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { NextResponse } from "next/server";

import { dataDir } from "@/lib/persistence/db";
import { flushPersistence } from "@/lib/persistence/sync";
import { runOverdueDigest } from "@/modules/tasks/overdue-digest";

export const dynamic = "force-dynamic";

/**
 * Runs the daily overdue digest (idempotent per user per day). Called by the
 * local fallback timer (boot.ts) when Inngest is not running. Auth: the
 * per-boot secret in <dataDir>/backup.token (0600), same as db-backup.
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
  const result = await runOverdueDigest();
  await flushPersistence(null);
  return NextResponse.json(result);
}
