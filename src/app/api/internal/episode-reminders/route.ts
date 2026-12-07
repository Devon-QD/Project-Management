import { timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { NextResponse } from "next/server";

import { dataDir } from "@/lib/persistence/db";
import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import {
  EPISODE_REMINDER_COLLECTIONS,
  runEpisodeReminders,
} from "@/modules/tasks/episode-reminders";

export const dynamic = "force-dynamic";

/**
 * At risk / Blocked reminders (1.46.0), idempotent per episode per day.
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
  // Another worker may have changed an episode since this one last read.
  await reloadSqlCollections(new Set(EPISODE_REMINDER_COLLECTIONS), { force: true });
  const result = await runEpisodeReminders();
  await flushPersistence(null);
  return NextResponse.json(result);
}
