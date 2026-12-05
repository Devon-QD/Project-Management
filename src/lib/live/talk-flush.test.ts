/**
 * Talk pushes leave a worker only after their rows are committed (1.20.0):
 * whichever worker answers the browser's refetch must already see them.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it, vi } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pmtu-talk-"));
process.env.PM_TU_DATA_DIR = dir;
delete process.env.DATABASE_URL;

afterAll(async () => {
  const g = globalThis as Record<symbol, unknown>;
  const db = (await g[Symbol.for("pm-tu.db")]) as { close(): Promise<void> } | undefined;
  const sync = g[Symbol.for("pm-tu.persistence.sync")] as { timer?: NodeJS.Timeout } | undefined;
  if (sync?.timer) clearInterval(sync.timer);
  await db?.close();
  for (const key of ["pm-tu.db", "pm-tu.persistence", "pm-tu.persistence.sync", "pm-tu.secrets.key"]) {
    delete g[Symbol.for(key)];
  }
  vi.resetModules();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("talk after commit", () => {
  it("queues pushes until the flush commits their rows, then hands them to the streams", async () => {
    const { bootPersistence, flushPersistence, persistenceDb } = await import(
      "@/lib/persistence/sync"
    );
    await bootPersistence({
      onHydrated: async () => {
        (await import("@/lib/persistence/reference")).registerReferenceData();
        await import("@/lib/auth/local-users");
        await import("@/modules/projects/store");
        await import("@/modules/tasks/store");
        await import("@/modules/notifications/store");
      },
    });
    const { subscribeLiveSse } = await import("@/lib/live/hub");
    const { queuedTalk } = await import("@/lib/live/talk");
    const { pushNotification } = await import("@/modules/notifications/store");
    const db = persistenceDb()!;

    const delivered: { userIds: string[]; rowInSql: Promise<number> }[] = [];
    const off = subscribeLiveSse({
      enqueue: () => {},
      close: () => {},
      talk: (p) => {
        // Ask SQL the moment the push is handed over.
        delivered.push({
          userIds: p.userIds,
          rowInSql: db
            .query<{ n: number }>(
              "SELECT COUNT(*)::int AS n FROM notifications WHERE user_id = $1 AND title = $2",
              [p.userIds[0], "Talk after commit"]
            )
            .then((r) => Number(r.rows[0]?.n ?? 0)),
        });
        return null;
      },
    });

    const user = "00000000-0000-4000-8000-000000000103";
    pushNotification({
      org_id: "00000000-0000-4000-8000-000000000001",
      user_id: user,
      title: "Talk after commit",
      body: "",
      event_key: "member.added",
      project_id: null,
      entity_type: null,
      entity_id: null,
      channels: ["in_app"],
    });
    // Saved in RAM only: nothing goes out yet.
    expect(delivered).toHaveLength(0);
    expect(queuedTalk()).toHaveLength(1);

    await flushPersistence(null);
    expect(queuedTalk()).toHaveLength(0);
    expect(delivered).toHaveLength(1);
    expect(delivered[0]!.userIds).toEqual([user]);
    expect(await delivered[0]!.rowInSql).toBe(1);

    // The next save goes out with its own flush, after its own commit.
    pushNotification({
      org_id: "00000000-0000-4000-8000-000000000001",
      user_id: user,
      title: "Talk after commit",
      body: "again",
      event_key: "member.added",
      project_id: null,
      entity_type: null,
      entity_id: null,
      channels: ["in_app"],
    });
    await flushPersistence(null);
    await flushPersistence(null);
    expect(delivered).toHaveLength(2);
    expect(await delivered[1]!.rowInSql).toBe(2);
    off();
  }, 60_000);
});
