import "server-only";

import { NextResponse } from "next/server";

import { hasBackupToken } from "@/lib/install/backup-token";
import { runOnce } from "@/lib/persistence/job-claims";
import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import { tzDateIso } from "@/lib/schedule/progress";

/**
 * A scheduled job the local timer (boot.ts) calls when Inngest is not
 * running. Auth: the per-boot secret in <dataDir>/backup.token (0600). Runs
 * once per day across workers, on fresh rows, and saves before it answers.
 */
export async function internalDailyJob(
  request: Request,
  job: string,
  collections: Iterable<string>,
  run: () => Promise<unknown>
) {
  if (!hasBackupToken(request)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const result = await runOnce(job, tzDateIso(new Date()), async () => {
    await reloadSqlCollections(new Set(collections), { force: true });
    const out = await run();
    await flushPersistence(null);
    return out;
  });
  return NextResponse.json(result ?? { skipped: "already ran today" });
}
