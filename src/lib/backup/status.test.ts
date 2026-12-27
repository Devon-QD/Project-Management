import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { readBackupStatus } from "@/lib/backup/status";

const now = Date.parse("2026-12-27T12:00:00Z");

function withFile(content: unknown) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "backup-"));
  if (content !== undefined) {
    fs.writeFileSync(path.join(dir, "backup-status.json"), JSON.stringify(content));
  }
  return readBackupStatus(now, dir);
}

describe("backup status", () => {
  it("knows good, late, failed and never reported apart", () => {
    expect(withFile(undefined).state).toBe("unknown");
    expect(withFile({ ok: true, last_ok_at: "2026-12-27T02:15:00Z" }).state).toBe("ok");
    expect(withFile({ ok: true, last_ok_at: "2026-12-25T02:15:00Z" }).state).toBe("late");
    expect(
      withFile({ ok: false, last_ok_at: "2026-12-15T02:15:00Z", error: "pg_dump failed" })
    ).toEqual({ state: "failed", lastOkAt: "2026-12-15T02:15:00.000Z", error: "pg_dump failed" });
    expect(withFile({ ok: false }).lastOkAt).toBeNull();
  });
});
