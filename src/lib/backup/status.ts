import "server-only";

import fs from "node:fs";
import path from "node:path";

/**
 * The server's nightly backup (scripts/ops/pm-tu-pg-backup.sh) leaves its
 * result in the data folder, so the app can say when backups stop.
 */
export type BackupStatus = {
  state: "ok" | "late" | "failed" | "unknown";
  /** Last backup that finished, ISO; null when none is recorded. */
  lastOkAt: string | null;
  /** What went wrong the last time, when it failed. */
  error: string | null;
};

/** Nightly, plus a few hours for a slow or late run. */
const LATE_AFTER_MS = 30 * 3_600_000;

export function readBackupStatus(now = Date.now(), dir = dataDir()): BackupStatus {
  let raw: { ok?: unknown; last_ok_at?: unknown; error?: unknown };
  try {
    raw = JSON.parse(fs.readFileSync(path.join(dir, "backup-status.json"), "utf8"));
  } catch {
    return { state: "unknown", lastOkAt: null, error: null };
  }
  const at = typeof raw.last_ok_at === "string" ? Date.parse(raw.last_ok_at) : NaN;
  const lastOkAt = Number.isFinite(at) ? new Date(at).toISOString() : null;
  if (raw.ok !== true) {
    return {
      state: "failed",
      lastOkAt,
      error: typeof raw.error === "string" ? raw.error.slice(0, 200) : null,
    };
  }
  return {
    state: lastOkAt && now - at <= LATE_AFTER_MS ? "ok" : "late",
    lastOkAt,
    error: null,
  };
}

function dataDir() {
  return process.env.PM_TU_DATA_DIR ?? path.join(process.cwd(), ".data");
}
