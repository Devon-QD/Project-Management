/**
 * `<entity>.seed` audit rows are written once per collection, however many
 * app workers boot together (1.24.1). Before, each of the 3 workers saw a
 * new collection as uninitialised and wrote its own seed row.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it, vi } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pmtu-seed-audit-"));
process.env.PM_TU_DATA_DIR = dir;
delete process.env.DATABASE_URL;

afterAll(async () => {
  const g = globalThis as Record<symbol, unknown>;
  const db = (await g[Symbol.for("pm-tu.db")]) as
    | { close(): Promise<void> }
    | undefined;
  const sync = g[Symbol.for("pm-tu.persistence.sync")] as
    | { timer?: NodeJS.Timeout }
    | undefined;
  if (sync?.timer) clearInterval(sync.timer);
  await db?.close();
  for (const key of [
    "pm-tu.db",
    "pm-tu.persistence",
    "pm-tu.persistence.sync",
    "pm-tu.secrets.key",
  ]) {
    delete g[Symbol.for(key)];
  }
  vi.resetModules();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function boot() {
  const sync = await import("@/lib/persistence/sync");
  await sync.bootPersistence({
    onHydrated: async () => {
      (await import("@/lib/persistence/reference")).registerReferenceData();
      await import("@/lib/auth/local-users");
      await import("@/modules/projects/store");
      await import("@/modules/tasks/store");
      await import("@/modules/budget/store");
      await import("@/modules/field/photos");
      await import("@/modules/announcements/store");
      await import("@/modules/directory/store");
      (await import("@/lib/demo/seed")).ensureDemoSeed();
    },
  });
  const { persistGlobal } = await import("@/lib/persistence/state");
  const { ENTITY_SPECS } = await import("@/lib/persistence/schema");
  const db = sync.persistenceDb()!;
  const seedRows = async () =>
    (
      await db.query<{ action: string; n: number }>(
        `SELECT action, count(*)::int AS n FROM audit_log
          WHERE action LIKE '%.seed' GROUP BY action ORDER BY action`
      )
    ).rows;
  /**
   * What a worker that read persisted_collections before another worker
   * committed does: it still thinks `keys` are new, and flushes.
   */
  const flushAsStaleWorker = async (keys: string[]) => {
    for (const key of keys) persistGlobal().initialized.delete(key);
    await sync.flushPersistence(null, { live: false });
  };
  return { db, seedRows, flushAsStaleWorker, persistGlobal, ENTITY_SPECS };
}

describe("seed audit rows", () => {
  // Boots PGlite with the full migration several times: 4–5 s alone, more
  // when the whole suite shares the CPU.
  it("writes each <entity>.seed row once, even when workers boot together", { timeout: 30_000 }, async () => {
    const { db, seedRows, flushAsStaleWorker, persistGlobal, ENTITY_SPECS } =
      await boot();

    // First boot of an empty database: one seed row per audited collection.
    const first = await seedRows();
    expect(first.length).toBeGreaterThan(0);
    expect(first.filter((r) => r.n !== 1)).toEqual([]);

    // Workers 2 and 3 loaded the (then empty) list before worker 1 committed.
    const all = [...persistGlobal().initialized];
    await flushAsStaleWorker(all);
    await flushAsStaleWorker(all);
    expect(await seedRows()).toEqual(first);
    // They still learn that the collections are initialised.
    expect(all.every((k) => persistGlobal().initialized.has(k))).toBe(true);

    // A collection added by a new release: the first worker to commit
    // writes its seed row; the others that raced it write none.
    const spec = ENTITY_SPECS.find(
      (s) => !s.reference && !s.noAudit && all.includes(s.key)
    )!;
    await db.query("DELETE FROM persisted_collections WHERE key = $1", [
      spec.key,
    ]);
    await flushAsStaleWorker([spec.key]);
    await flushAsStaleWorker([spec.key]);
    await flushAsStaleWorker([spec.key]);
    const action = `${spec.entityType}.seed`;
    expect(await seedRows()).toEqual(
      first.map((r) => (r.action === action ? { action, n: 2 } : r))
    );
    const marked = await db.query(
      "SELECT 1 FROM persisted_collections WHERE key = $1",
      [spec.key]
    );
    expect(marked.rows).toHaveLength(1);
  });
});
