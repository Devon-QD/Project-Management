import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import type { Db, Exclusive, Queryable } from "@/lib/persistence/db";
import {
  CALC_ENGINE_VERSION,
  cachedCalc,
  calcCacheStats,
  forgetProjectCalcs,
  inputsDigest,
  type Snapshot,
  type SnapshotStore,
} from "@/lib/schedule/calc-cache";
import { pgSnapshotStore } from "@/lib/schedule/calc-snapshot-store";

describe("inputsDigest", () => {
  it("ignores key order and sees every value", () => {
    expect(inputsDigest({ a: 1, b: [2, "x"] })).toBe(inputsDigest({ b: [2, "x"], a: 1 }));
    expect(inputsDigest({ a: 1 })).not.toBe(inputsDigest({ a: 2 }));
    expect(inputsDigest({ a: 1 })).not.toBe(inputsDigest({ a: "1" }));
    expect(inputsDigest([1, 2])).not.toBe(inputsDigest([[1, 2]]));
    expect(inputsDigest({ a: null })).not.toBe(inputsDigest({ a: undefined }));
    expect(inputsDigest({ a: undefined })).not.toBe(inputsDigest({}));
    expect(inputsDigest(0)).not.toBe(inputsDigest(-0));
    expect(inputsDigest(NaN)).toBe(inputsDigest(NaN));
    expect(inputsDigest("ab")).not.toBe(inputsDigest(["a", "b"]));
    expect(inputsDigest(new Set([1, 2]))).toBe(inputsDigest(new Set([2, 1])));
  });

  it("walks a shared object once, and refuses functions", () => {
    const cal = { weekdays: [false, true, true, true, true, true, false], exceptions: [{ date: "2027-01-01", working: false }] };
    const shared = Array.from({ length: 1000 }, (_, i) => ({ id: `t${i}`, calendar: cal }));
    const copies = Array.from({ length: 1000 }, (_, i) => ({ id: `t${i}`, calendar: structuredClone(cal) }));
    // Same content through other references is the same input in content,
    // but the digest may differ (it is never equal for different content).
    expect(inputsDigest(shared)).toBe(inputsDigest(shared.map((t) => ({ ...t }))));
    expect(typeof inputsDigest(copies)).toBe("string");
    expect(() => inputsDigest({ f: () => 1 })).toThrow(TypeError);
  });
});

/** A store shared by "workers" (each worker = its own memory, cleared between calls). */
function memoryStore(opts: { locked?: () => boolean } = {}) {
  const rows = new Map<string, Snapshot>();
  const writes: Snapshot[] = [];
  const store: SnapshotStore = {
    read: async (p, k) => rows.get(`${p}|${k}`) ?? null,
    write: async (s) => {
      writes.push(s);
      rows.set(`${s.projectId}|${s.kind}`, s);
    },
    exclusive: async (_p, _k, fn) => (opts.locked?.() ? { ran: false as const } : { ran: true as const, value: await fn() }),
  };
  return { store, rows, writes };
}

describe("cachedCalc", () => {
  beforeEach(() => forgetProjectCalcs());

  it("calculates once per digest and serves memory after", async () => {
    let runs = 0;
    const calc = () => {
      runs += 1;
      return { answer: 42 };
    };
    const a = await cachedCalc("p", "cpm", "d1", calc);
    const b = await cachedCalc("p", "cpm", "d1", calc);
    expect([a.source, b.source]).toEqual(["computed", "memory"]);
    expect(b.value).toEqual({ answer: 42 });
    expect(runs).toBe(1);
    const c = await cachedCalc("p", "cpm", "d2", calc);
    expect(c.source).toBe("computed");
    expect(runs).toBe(2);
  });

  it("shares one calculation between simultaneous requests", async () => {
    let runs = 0;
    const calc = async () => {
      runs += 1;
      await new Promise((r) => setTimeout(r, 20));
      return runs;
    };
    const all = await Promise.all(Array.from({ length: 8 }, () => cachedCalc("p", "load", "d", calc)));
    expect(runs).toBe(1);
    expect(new Set(all.map((x) => x.value))).toEqual(new Set([1]));
    expect(calcCacheStats().inFlight).toBe(0);
  });

  it("reuses another worker's stored snapshot", async () => {
    const { store, writes } = memoryStore();
    let runs = 0;
    const calc = () => ++runs;
    await cachedCalc("p", "cpm", "d", calc, { store });
    forgetProjectCalcs(); // another worker: empty memory, same database
    const other = await cachedCalc("p", "cpm", "d", calc, { store });
    expect(other.source).toBe("database");
    expect(runs).toBe(1);
    expect(writes).toHaveLength(1);
  });

  it("never serves a stored snapshot for other inputs or another engine version", async () => {
    const { store, rows } = memoryStore();
    rows.set("p|cpm", { projectId: "p", kind: "cpm", digest: "old", engine: CALC_ENGINE_VERSION, computedAt: "", ms: 1, value: "old" });
    rows.set("p|load", { projectId: "p", kind: "load", digest: "d", engine: CALC_ENGINE_VERSION - 1, computedAt: "", ms: 1, value: "old" });
    expect((await cachedCalc("p", "cpm", "new", () => "new", { store })).value).toBe("new");
    expect((await cachedCalc("p", "load", "d", () => "new", { store })).value).toBe("new");
  });

  it("with allowStale, shows the last result marked stale and refreshes it", async () => {
    const { store, rows } = memoryStore();
    rows.set("p|cpm", { projectId: "p", kind: "cpm", digest: "old", engine: CALC_ENGINE_VERSION, computedAt: "", ms: 1, value: "old" });
    const first = await cachedCalc("p", "cpm", "new", async () => "new", { store, allowStale: true });
    expect(first).toMatchObject({ value: "old", stale: true, source: "stale" });
    await new Promise((r) => setTimeout(r, 10));
    const next = await cachedCalc("p", "cpm", "new", async () => "never", { store, allowStale: true });
    expect(next).toMatchObject({ value: "new", stale: false });
  });

  it("waits for the worker holding the lock, then calculates itself if it never finishes", async () => {
    const { store, rows } = memoryStore({ locked: () => true });
    setTimeout(() => {
      rows.set("p|cpm", { projectId: "p", kind: "cpm", digest: "d", engine: CALC_ENGINE_VERSION, computedAt: "", ms: 1, value: "theirs" });
    }, 80);
    const got = await cachedCalc("p", "cpm", "d", () => "mine", { store, waitMs: 1000 });
    expect(got).toMatchObject({ value: "theirs", source: "database" });
    forgetProjectCalcs();
    const late = await cachedCalc("p", "other", "d", () => "mine", { store, waitMs: 100 });
    expect(late).toMatchObject({ value: "mine", source: "computed" });
  });

  it("keeps a bounded number of snapshots in memory", async () => {
    for (let i = 0; i < 60; i++) await cachedCalc(`p${i}`, "cpm", "d", () => i);
    expect(calcCacheStats().entries).toBeLessThanOrEqual(calcCacheStats().limit);
  });
});

describe("pgSnapshotStore on PGlite", () => {
  const pg = new PGlite();
  const q: Queryable = {
    query: async <T,>(sql: string, params?: unknown[]) => ({ rows: (await pg.query<T>(sql, params)).rows }),
  };
  const db: Db = {
    kind: "pglite",
    describe: "PGlite (memory)",
    ...q,
    exec: async (sql) => {
      await pg.exec(sql);
    },
    transaction: (fn) => pg.transaction(async (tx) => fn({ query: async <T,>(s: string, p?: unknown[]) => ({ rows: (await tx.query<T>(s, p)).rows }) })),
    runExclusive: (fn) => fn({ ...q, exec: async (sql: string) => void (await pg.exec(sql)) } as Exclusive),
    close: () => pg.close(),
  };
  afterAll(() => pg.close());

  it("writes, reads back and replaces the latest snapshot", async () => {
    const store = pgSnapshotStore(db, () => "org-1");
    expect(await store.read("p", "cpm")).toBeNull();
    const snap: Snapshot = {
      projectId: "p",
      kind: "cpm",
      digest: "abc",
      engine: CALC_ENGINE_VERSION,
      computedAt: "2026-12-05T10:00:00.000Z",
      ms: 12.5,
      value: { rows: [{ id: "t1", es: 0, ef: 3 }], text: "Pour slab 'L2'" },
    };
    await store.write(snap);
    expect(await store.read("p", "cpm")).toEqual(snap);
    await store.write({ ...snap, digest: "def", value: { rows: [] } });
    expect(await store.read("p", "cpm")).toMatchObject({ digest: "def", value: { rows: [] } });
    const org = await pg.query<{ org_id: string }>("SELECT org_id FROM schedule_calc_snapshots");
    expect(org.rows).toEqual([{ org_id: "org-1" }]);
  });

  it("serves cachedCalc across workers", async () => {
    forgetProjectCalcs();
    const store = pgSnapshotStore(db);
    let runs = 0;
    await cachedCalc("p2", "load", "d", () => ({ n: ++runs }), { store });
    forgetProjectCalcs();
    const again = await cachedCalc("p2", "load", "d", () => ({ n: ++runs }), { store });
    expect(again).toMatchObject({ source: "database", value: { n: 1 } });
  });
});
