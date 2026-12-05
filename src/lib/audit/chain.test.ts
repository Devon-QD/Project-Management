import { describe, expect, it } from "vitest";

import {
  AUDIT_COLS,
  AuditChainVerifier,
  BREAK_LIST_CAP,
  appendAuditRows,
  canonicalJson,
  hashAudit,
  verifyAuditChainDb,
  type AuditChainRow,
  type AuditRowInsert,
} from "@/lib/audit/chain";
import type { Queryable } from "@/lib/persistence/db";
import { applyOrgRls } from "@/lib/persistence/rls";
import { AUDIT_DDL } from "@/lib/persistence/sync";

type TxDb = Queryable & {
  transaction<T>(
    fn: (tx: Queryable) => Promise<T>,
    orgId?: string | null
  ): Promise<T>;
};

let n = 0;
function row(over: Partial<AuditRowInsert> = {}): AuditRowInsert {
  n++;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    occurred_at: new Date(Date.UTC(2026, 11, 5, 3, 0, 0, n)).toISOString(),
    actor_id: "u1",
    action: "task.update",
    entity_type: "task",
    entity_id: `t${n}`,
    before_data: { progress: n },
    after_data: { progress: n + 1 },
    source: "change",
    module: "tasks",
    org_id: null,
    ...over,
  };
}

/** Rows chained the way appendAuditRows chains them, with seq 1..n. */
function chain(count: number): AuditChainRow[] {
  const out: AuditChainRow[] = [];
  let prev: string | null = null;
  for (let i = 0; i < count; i++) {
    const r = row();
    const hash = hashAudit(prev, r);
    out.push({ ...r, seq: i + 1, prev_hash: prev, hash });
    prev = hash;
  }
  return out;
}

function verify(rows: AuditChainRow[]) {
  const v = new AuditChainVerifier();
  for (const r of rows) v.push(r);
  return v.report();
}

describe("hashAudit", () => {
  // Live row #856 (system role seed, 2026-11-28): every release must keep
  // producing this digest or the existing chain stops verifying.
  const live = {
    id: "d6199f68-43a6-4a77-be1e-1d65edaac64a",
    actor_id: null,
    action: "role.create",
    entity_type: "role",
    entity_id: "00000000-0000-4000-8000-000000000011",
    before_data: null,
    after_data: {
      id: "00000000-0000-4000-8000-000000000011",
      name: "Admin",
      is_system: true,
      system_key: "Admin",
      description: "Admin (system role)",
      default_scope: "all",
    },
  };
  const digest =
    "582f1c571ce4c93153c95f634f687b345d0f92ada99e0cf29cf070b637f9ef7b";

  it("matches a row already in the live chain, however occurred_at arrives", () => {
    for (const occurred_at of [
      "2026-11-28T17:32:12.554Z",
      "2026-11-28T17:32:12.554+00:00",
      "2026-11-28 13:32:12.554-04",
      new Date("2026-11-28T17:32:12.554Z"),
    ]) {
      expect(hashAudit(null, { ...live, occurred_at })).toBe(digest);
    }
  });

  it("hashes a value the same before and after a JSON/jsonb round trip", () => {
    const messy = {
      when: new Date("2026-12-05T01:02:03.004Z"),
      gone: undefined,
      fn: () => 1,
      list: [1, undefined, () => 2, NaN, 1e21, 0.1 + 0.2, "é "],
      nested: { b: 2, a: { z: null, y: [new Date(0)] } },
    };
    const roundTripped = JSON.parse(JSON.stringify(messy)) as unknown;
    expect(canonicalJson(messy)).toBe(canonicalJson(roundTripped));
    const base = row();
    expect(hashAudit("p", { ...base, after_data: messy })).toBe(
      hashAudit("p", { ...base, after_data: roundTripped })
    );
    expect(hashAudit("p", { ...base, entity_id: undefined as never })).toBe(
      hashAudit("p", { ...base, entity_id: null })
    );
  });
});

describe("AuditChainVerifier", () => {
  it("reports an unbroken chain as intact", () => {
    const r = verify(chain(5));
    expect(r).toMatchObject({
      ok: true,
      status: "intact",
      checked: 5,
      first_seq: 1,
      head_seq: 5,
      verified_from_seq: 1,
      verified_rows: 5,
      unexplained_count: 0,
    });
  });

  it("flags an edited row as unexplained", () => {
    const rows = chain(5);
    rows[2] = { ...rows[2]!, after_data: { progress: 99 } };
    const r = verify(rows);
    expect(r.ok).toBe(false);
    expect(r.status).toBe("broken");
    expect(r.unexplained).toEqual([
      expect.objectContaining({ kind: "content", seq: 3 }),
    ]);
    expect(r.verified_from_seq).toBe(4);
    expect(r.summary).toMatch(/^Chain broken: 1 unexplained break/);
  });

  it("flags a removed row as an unexplained gap", () => {
    const rows = chain(5);
    rows.splice(2, 1);
    const r = verify(rows);
    expect(r.status).toBe("broken");
    expect(r.unexplained).toEqual([
      expect.objectContaining({ kind: "gap", seq: 4, previous_seq: 2 }),
    ]);
    expect(r.verified_from_seq).toBe(4);
  });

  it("explains gaps covered by a later audit.purge row", () => {
    const rows = chain(8);
    rows.splice(2, 2); // seq 3–4 removed
    const prev = rows.at(-1)!;
    const purge = row({
      action: "audit.purge",
      entity_type: "audit_log",
      entity_id: null,
      before_data: null,
      after_data: {
        from_seq: 3,
        to_seq: 4,
        removed: 2,
        archive: "a.jsonl.gz",
        archive_sha256: "ab",
      },
    });
    const hash = hashAudit(prev.hash, purge);
    rows.push({ ...purge, seq: 9, prev_hash: prev.hash, hash });
    const r = verify(rows);
    expect(r).toMatchObject({
      ok: true,
      status: "known_breaks",
      unexplained_count: 0,
      verified_from_seq: 5,
      verified_rows: 5,
    });
    expect(r.purges).toEqual([
      expect.objectContaining({ seq: 9, from_seq: 3, removed: 2, gaps: 1 }),
    ]);
    expect(r.summary).toContain("No tampering found");
  });

  it("does not let a purge explain gaps written after it", () => {
    const rows = chain(3);
    const purge = row({
      action: "audit.purge",
      after_data: { from_seq: 1, to_seq: 1, removed: 0 },
    });
    const ph = hashAudit(rows[2]!.hash, purge);
    rows.push({ ...purge, seq: 4, prev_hash: rows[2]!.hash, hash: ph });
    const late = row();
    rows.push({
      ...late,
      seq: 6,
      prev_hash: "f".repeat(64),
      hash: hashAudit("f".repeat(64), late),
    });
    expect(verify(rows).status).toBe("broken");
  });

  it("reports stale-head forks as known, not as tampering", () => {
    const rows = chain(4);
    // Worker B still thinks #2 is the head when it writes #5.
    const r5 = row();
    const h5 = hashAudit(rows[1]!.hash, r5);
    rows.push({ ...r5, seq: 5, prev_hash: rows[1]!.hash, hash: h5 });
    const r6 = row();
    rows.push({ ...r6, seq: 6, prev_hash: h5, hash: hashAudit(h5, r6) });
    const r = verify(rows);
    expect(r).toMatchObject({
      ok: true,
      status: "known_breaks",
      forks: { rows: 1, first_seq: 5, last_seq: 5 },
      verified_from_seq: 5,
      verified_rows: 2,
    });
  });
});

describe("AuditChainVerifier break list (Settings → Audit → Chain check)", () => {
  const at = (day: number, s: number) =>
    new Date(Date.UTC(2026, 10, day, 12, 0, s)).toISOString();

  /** Rows chained in order; `prevHash` overrides the link for one row. */
  function builder() {
    const rows: AuditChainRow[] = [];
    let prev: string | null = null;
    let seq = 0;
    const add = (
      over: Partial<AuditRowInsert>,
      prevHash: string | null = prev
    ) => {
      const r = row(over);
      const hash = hashAudit(prevHash, r);
      const out = { ...r, seq: ++seq, prev_hash: prevHash, hash };
      rows.push(out);
      prev = hash;
      return out;
    };
    return { rows, add };
  }

  it("lists every break with its kind, date and explanation, and counts them by day", () => {
    const { rows, add } = builder();
    add({ occurred_at: at(28, 1) }); // #1
    const two = add({ occurred_at: at(28, 2) }); // #2
    add({ occurred_at: at(28, 3) }); // #3
    add({ occurred_at: at(28, 4), action: "task.create" }, two.hash); // #4 stale head
    add({ occurred_at: at(29, 1), action: "schedule_scenario.seed" }, null); // #5 empty head
    add({ occurred_at: at(29, 2) }); // #6, purged below
    add({ occurred_at: at(29, 3) }); // #7 its predecessor is gone
    add({
      occurred_at: at(29, 9),
      action: "audit.purge",
      entity_type: "audit_log",
      entity_id: null,
      before_data: null,
      after_data: { from_seq: 6, to_seq: 6, removed: 1 },
    }); // #8
    add({ occurred_at: at(30, 1) }, "f".repeat(64)); // #9 unexplained gap
    add({ occurred_at: at(30, 2) }); // #10
    add({ occurred_at: at(30, 3) }); // #11, edited below
    rows.splice(5, 1);
    rows[rows.length - 1] = { ...rows.at(-1)!, after_data: { progress: 999 } };

    const v = new AuditChainVerifier({ listBreaks: true });
    for (const r of rows) v.push(r);
    const report = v.report();
    expect(report.status).toBe("broken");
    expect(report.breaks?.rows).toEqual([
      {
        seq: 4,
        occurred_at: at(28, 4),
        action: "task.create",
        kind: "stale_head",
        previous_seq: 3,
        links_to_seq: 2,
        purge_seq: null,
        explained: true,
      },
      expect.objectContaining({ seq: 5, kind: "stale_head", links_to_seq: null, explained: true }),
      expect.objectContaining({ seq: 7, kind: "missing_predecessor", previous_seq: 5, purge_seq: 8, explained: true }),
      expect.objectContaining({ seq: 9, kind: "missing_predecessor", purge_seq: null, explained: false }),
      expect.objectContaining({ seq: 11, kind: "content", explained: false }),
    ]);
    expect(report.breaks?.days).toEqual([
      {
        day: "2026-11-28",
        total: 1,
        content: 0,
        missing_predecessor: 0,
        stale_head: 1,
        unexplained: 0,
        first_seq: 4,
        last_seq: 4,
        first_at: at(28, 4),
        last_at: at(28, 4),
      },
      expect.objectContaining({ day: "2026-11-29", total: 2, stale_head: 1, missing_predecessor: 1, unexplained: 0 }),
      expect.objectContaining({ day: "2026-11-30", total: 2, missing_predecessor: 1, content: 1, unexplained: 2 }),
    ]);
    expect(report.breaks).toMatchObject({
      total: 5,
      first_at: at(28, 4),
      last_at: at(30, 3),
    });
    // The same counts the badge uses.
    expect(report.forks?.rows).toBe(2);
    expect(report.unexplained_count).toBe(2);
  });

  it("leaves the list out unless asked, and caps it while still counting", () => {
    const { rows } = builder();
    for (let i = 0; i < BREAK_LIST_CAP + 5; i++) {
      const r = row({ occurred_at: at(28, i % 60) });
      rows.push({ ...r, seq: i + 1, prev_hash: null, hash: hashAudit(null, r) });
    }
    expect(verify(rows).breaks).toBeUndefined();
    const v = new AuditChainVerifier({ listBreaks: true });
    for (const r of rows) v.push(r);
    const { breaks } = v.report();
    // Row #1 starts the chain, so every later row is a break.
    expect(breaks?.total).toBe(BREAK_LIST_CAP + 4);
    expect(breaks?.rows).toHaveLength(BREAK_LIST_CAP);
    expect(breaks?.days).toEqual([
      expect.objectContaining({ day: "2026-11-28", total: BREAK_LIST_CAP + 4 }),
    ]);
  });
});

// ------------------------------------------------------------ writers

/**
 * Model of Postgres for the statements appendAuditRows sends: READ
 * COMMITTED (other transactions' rows visible once committed), identity seq
 * taken at INSERT, and a transaction-scoped advisory lock inside
 * audit_log_chain_head. Every statement yields, so transactions interleave.
 */
class InterleavingPg {
  committed: AuditChainRow[] = [];
  private seq = 0;
  private lock: Promise<void> = Promise.resolve();
  private yieldTurn = () =>
    new Promise<void>((r) => setTimeout(r, Math.random() * 3));

  async transaction(fn: (tx: Queryable) => Promise<void>) {
    let release = () => {};
    const mine: AuditChainRow[] = [];
    const tx: Queryable = {
      query: async <T>(sql: string, params: unknown[] = []) => {
        await this.yieldTurn();
        if (sql.includes("audit_log_chain_head(")) {
          const held = this.lock;
          this.lock = new Promise<void>((r) => (release = r));
          await held;
          await this.yieldTurn();
          const hash = this.committed.at(-1)?.hash ?? null;
          return { rows: [{ hash }] as T[] };
        }
        if (sql.startsWith("INSERT INTO audit_log")) {
          for (let i = 0; i < params.length; i += AUDIT_COLS.length) {
            const r = Object.fromEntries(
              AUDIT_COLS.map((c, j) => [c, params[i + j]])
            ) as Record<string, unknown>;
            const json = (v: unknown) =>
              v == null ? null : (JSON.parse(String(v)) as unknown);
            mine.push({
              ...(r as AuditChainRow),
              seq: ++this.seq,
              before_data: json(r.before_data),
              after_data: json(r.after_data),
            });
          }
          return { rows: [] as T[] };
        }
        throw new Error(`unexpected SQL: ${sql}`);
      },
    };
    try {
      await fn(tx);
      await this.yieldTurn();
      this.committed.push(...mine);
    } finally {
      release();
    }
  }
}

describe("appendAuditRows", () => {
  it("keeps one chain when several workers append at once", async () => {
    const pg = new InterleavingPg();
    const workers = 3;
    const flushesPerWorker = 15;
    await Promise.all(
      Array.from({ length: workers * flushesPerWorker }, (_, i) =>
        pg.transaction((tx) =>
          appendAuditRows(
            tx,
            Array.from({ length: 1 + (i % 3) }, () => row())
          )
        )
      )
    );
    const rows = pg.committed.sort((a, b) => a.seq - b.seq);
    expect(rows.length).toBe(90);
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i]!.prev_hash).toBe(rows[i - 1]!.hash);
    }
    expect(verify(rows)).toMatchObject({ status: "intact", checked: 90 });
  });
});

async function pglite(opts: { isoTimestamps: boolean }): Promise<TxDb> {
  const { PGlite, types } = await import("@electric-sql/pglite");
  const db = new PGlite({
    parsers: opts.isoTimestamps
      ? { [types.TIMESTAMPTZ]: (v: string) => new Date(v).toISOString() }
      : {},
  });
  await db.waitReady;
  await db.exec(AUDIT_DDL);
  const wrap = (q: { query: typeof db.query }): Queryable => ({
    query: async <T>(sql: string, params?: unknown[]) => ({
      rows: (await q.query<T>(sql, params)).rows,
    }),
  });
  return {
    ...wrap(db),
    transaction: (fn, orgId) =>
      db.transaction(async (raw) => {
        const tx = wrap(raw);
        if (orgId) {
          await tx.query("SELECT set_config('app.current_org_id', $1, true)", [
            orgId,
          ]);
        }
        return fn(tx);
      }),
  };
}

describe("audit chain in Postgres (PGlite)", () => {
  it("verifies what it wrote, whatever the driver returns for timestamptz", async () => {
    for (const isoTimestamps of [true, false]) {
      const db = await pglite({ isoTimestamps });
      await db.transaction((tx) =>
        appendAuditRows(tx, [
          row({ occurred_at: "2026-12-05 01:02:03.456789-04" }),
          row({ occurred_at: new Date() as never }),
          row({
            entity_id: undefined as never,
            before_data: { z: 1, a: [1, undefined, 2], when: new Date(0) },
            after_data: { big: 1e21, small: 1e-7, sum: 0.1 + 0.2, s: 'é\n"' },
          }),
        ])
      );
      for (let i = 0; i < 3; i++) {
        await db.transaction((tx) => appendAuditRows(tx, [row(), row()]));
      }
      await db.transaction((tx) => appendAuditRows(tx, []));
      const back = await db.query<{ occurred_at: unknown }>(
        "SELECT occurred_at FROM audit_log LIMIT 1"
      );
      expect(typeof back.rows[0]!.occurred_at).toBe(
        isoTimestamps ? "string" : "object"
      );
      const report = await verifyAuditChainDb(db, 4);
      expect(report).toMatchObject({
        ok: true,
        status: "intact",
        checked: 9,
        verified_rows: 9,
      });
    }
  }, 60_000);

  it("catches an edit made behind the append-only trigger", async () => {
    const db = await pglite({ isoTimestamps: true });
    await db.transaction((tx) => appendAuditRows(tx, [row(), row(), row()]));
    await db.query("ALTER TABLE audit_log DISABLE TRIGGER audit_log_no_update");
    await db.query(
      `UPDATE audit_log SET after_data = '{"progress": 100}' WHERE seq = 2`
    );
    const report = await verifyAuditChainDb(db);
    expect(report.status).toBe("broken");
    expect(report.unexplained).toEqual([
      expect.objectContaining({ kind: "content", seq: 2 }),
    ]);
  }, 60_000);

  it("chains from the global head inside org-scoped (RLS) transactions", async () => {
    const db = await pglite({ isoTimestamps: true });
    await applyOrgRls(db, true);
    await db.query("CREATE ROLE app_rls NOLOGIN");
    await db.query("GRANT SELECT, INSERT ON audit_log TO app_rls");
    const asOrg = (org: string, rows: AuditRowInsert[]) =>
      db.transaction(async (tx) => {
        await tx.query("SET LOCAL ROLE app_rls");
        await appendAuditRows(tx, rows);
        return (
          await tx.query<{ n: number }>(
            "SELECT count(*)::int AS n FROM audit_log"
          )
        ).rows[0]!.n;
      }, org);
    await asOrg("org-a", [row({ org_id: "org-a" }), row({ org_id: "org-a" })]);
    const visibleToB = await asOrg("org-b", [row({ org_id: "org-b" })]);
    await asOrg("org-a", [row({ org_id: "org-a" })]);
    // RLS really hides org-a's rows from org-b's transaction…
    expect(visibleToB).toBe(1);
    // …yet every row still extends the one global chain.
    expect(await verifyAuditChainDb(db)).toMatchObject({
      status: "intact",
      checked: 4,
    });
  }, 60_000);
});

/**
 * Real concurrency needs real Postgres. Point PM_TU_TEST_PG_URL at any
 * database you can create schemas in; the test works in a throwaway schema
 * and drops it afterwards.
 */
const PG_URL = process.env.PM_TU_TEST_PG_URL;

describe.skipIf(!PG_URL)("audit chain on Postgres (PM_TU_TEST_PG_URL)", () => {
  async function withSchema(
    fn: (connect: () => TxDb & { end(): Promise<void> }) => Promise<void>
  ) {
    const pg = await import("pg");
    const { Pool } = pg.default ?? pg;
    const schema = `audit_chain_test_${process.pid}_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const pools: { end(): Promise<void> }[] = [];
    const connect = () => {
      const pool = new Pool({
        connectionString: PG_URL,
        max: 4,
        options: `-c search_path=${schema}`,
      });
      pools.push(pool);
      const db: TxDb & { end(): Promise<void> } = {
        query: async <T>(sql: string, params?: unknown[]) => ({
          rows: (await pool.query(sql, params)).rows as T[],
        }),
        transaction: async (fn, orgId) => {
          const client = await pool.connect();
          try {
            await client.query("BEGIN");
            const tx: Queryable = {
              query: async <T>(sql: string, params?: unknown[]) => ({
                rows: (await client.query(sql, params)).rows as T[],
              }),
            };
            if (orgId) {
              await tx.query(
                "SELECT set_config('app.current_org_id', $1, true)",
                [orgId]
              );
            }
            const out = await fn(tx);
            await client.query("COMMIT");
            return out;
          } catch (err) {
            await client.query("ROLLBACK").catch(() => {});
            throw err;
          } finally {
            client.release();
          }
        },
        end: () => pool.end(),
      };
      return db;
    };
    try {
      await connect().query(AUDIT_DDL);
      await fn(connect);
    } finally {
      await Promise.all(pools.map((p) => p.end()));
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  }

  const sleep = (tx: Queryable) =>
    tx.query("SELECT pg_sleep($1)", [Math.random() * 0.02]);

  it("keeps one chain across workers writing at once", async () => {
    await withSchema(async (connect) => {
      const workers = [connect(), connect(), connect()];
      const orgs = [null, "org-a", "org-b"];
      let expected = 0;
      await Promise.all(
        workers.flatMap((w, wi) =>
          Array.from({ length: 25 }, (_, i) => {
            const rows = Array.from({ length: 1 + ((i + wi) % 3) }, () =>
              row()
            );
            expected += rows.length;
            return w.transaction(
              async (tx) => {
                await sleep(tx); // entity writes before the audit rows
                await appendAuditRows(tx, rows);
              },
              orgs[(i + wi) % 3]
            );
          })
        )
      );
      const report = await verifyAuditChainDb(workers[0]!, 50);
      expect(report).toMatchObject({
        ok: true,
        status: "intact",
        checked: expected,
        verified_rows: expected,
        forks: null,
      });
    });
  }, 120_000);

  it("control: reading the head without the lock does fork", async () => {
    await withSchema(async (connect) => {
      const workers = [connect(), connect(), connect()];
      await Promise.all(
        workers.flatMap((w) =>
          Array.from({ length: 10 }, () =>
            w.transaction(async (tx) => {
              const head =
                (
                  await tx.query<{ hash: string }>(
                    "SELECT hash FROM audit_log ORDER BY seq DESC LIMIT 1"
                  )
                ).rows[0]?.hash ?? null;
              await sleep(tx);
              const r = row();
              await tx.query(
                `INSERT INTO audit_log (id, occurred_at, source, module, action, entity_type, entity_id, actor_id, before_data, after_data, prev_hash, hash)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
                [
                  r.id,
                  r.occurred_at,
                  r.source,
                  r.module,
                  r.action,
                  r.entity_type,
                  r.entity_id,
                  r.actor_id,
                  JSON.stringify(r.before_data),
                  JSON.stringify(r.after_data),
                  head,
                  hashAudit(head, r),
                ]
              );
            })
          )
        )
      );
      const report = await verifyAuditChainDb(workers[0]!);
      expect(report.forks?.rows ?? 0).toBeGreaterThan(0);
    });
  }, 120_000);
});
