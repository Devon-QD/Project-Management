import { timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { dataDir } from "@/lib/persistence/db";

/**
 * Ops endpoints share the random token the app writes to
 * `<data dir>/backup.token` at every boot: only someone with a shell on the
 * server (or in the container) can read it.
 */
export function hasBackupToken(request: Request): boolean {
  let expected: Buffer;
  try {
    expected = fs.readFileSync(path.join(dataDir(), "backup.token"));
  } catch {
    return false;
  }
  const given = Buffer.from(request.headers.get("x-backup-token") ?? "");
  return given.length === expected.length && timingSafeEqual(given, expected);
}
