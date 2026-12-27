import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { isNotSavedError } from "@/lib/persistence/not-saved";

/**
 * What a "saved" message promises: the row is in the database when the flush
 * returns, an edit made during another save is not forgotten, and a refused
 * write is reported.
 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pmtu-saves-"));
process.env.PM_TU_DATA_DIR = dir;
delete process.env.DATABASE_URL;

type Tx = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };
type TestDb = Tx & {
  close(): Promise<void>;
  transaction: (fn: (tx: Tx) => Promise<unknown>, opts?: unknown) => Promise<unknown>;
};
const globals = globalThis as unknown as Record<symbol, unknown>;
let flush: typeof import("@/lib/persistence/sync").flushPersistence;
let org: string;
let projectId: string;

const engineDb = () =>
  (globals[Symbol.for("pm-tu.persistence.sync")] as { db: TestDb }).db;

async function sql(text: string, params: unknown[]) {
  return (await engineDb().query(text, params)).rows;
}

beforeAll(async () => {
  const sync = await import("@/lib/persistence/sync");
  flush = sync.flushPersistence;
  await sync.bootPersistence({
    onHydrated: async () => {
      (await import("@/lib/persistence/reference")).registerReferenceData();
      await import("@/lib/auth/local-users");
      await import("@/lib/org/settings-store");
      await import("@/lib/email/store");
      await import("@/modules/directory/store");
      await import("@/modules/contracts/store");
      await import("@/modules/procurement/store");
      await import("@/modules/field-control/store");
      await import("@/modules/schedule/baselines");
      (await import("@/lib/demo/seed")).ensureDemoSeed();
    },
  });
  const project = (await import("@/modules/projects/store")).listProjects()[0]!;
  org = project.org_id;
  projectId = project.id;
  // The idle timer would write in the background and hide a missed mark.
  const state = globals[Symbol.for("pm-tu.persistence.sync")] as { timer?: NodeJS.Timeout };
  if (state.timer) clearInterval(state.timer);
  await flush(null);
}, 60_000);

afterAll(async () => {
  await (globals[Symbol.for("pm-tu.db")] as Promise<TestDb> | undefined)?.then((d) => d.close());
  fs.rmSync(dir, { recursive: true, force: true });
  vi.resetModules();
});

describe("the email outbox", () => {
  it("records each try before sending, so one that was cut off is sent later", async () => {
    const providers = await import("@/lib/email/providers");
    const store = await import("@/lib/email/store");
    const { drainEmailQueue } = await import("@/lib/email/send");
    store.updateEmailSettings(org, { provider: "smtp", enabled: true, smtp_host: "mail.test" });
    const m = store.enqueueEmail({ org_id: org, to_email: "a@example.com", subject: "Hi", html: "Hi" });
    const stored = () => sql("SELECT status, attempts FROM email_messages WHERE id = $1", [m.id]);
    let during: unknown;
    const send = vi.spyOn(providers, "sendViaProvider").mockImplementationOnce(async () => {
      during = await stored();
      throw new Error("stopped");
    });
    await expect(drainEmailQueue()).rejects.toThrow("stopped");
    expect(during).toEqual([{ status: "sending", attempts: 1 }]);
    await drainEmailQueue();
    expect(send).toHaveBeenCalledTimes(1);

    send.mockResolvedValueOnce({ ok: true, provider: "smtp", messageId: "m1" });
    await drainEmailQueue(10, Date.now() + 16 * 60_000);
    expect(await stored()).toEqual([{ status: "sent", attempts: 2 }]);
    send.mockRestore();
  });
});

describe("every store marks what it changes", () => {
  it("directory", async () => {
    const d = await import("@/modules/directory/store");
    const row = d.createCompany({ org_id: org, name: "Alone Ltd", company_type: "supplier" });
    await flush(null);
    expect(await sql("SELECT name FROM companies WHERE id = $1", [row.id])).toEqual([{ name: "Alone Ltd" }]);
    d.updateCompany(row.id, { name: "Renamed Ltd" });
    await flush(null);
    expect(await sql("SELECT name FROM companies WHERE id = $1", [row.id])).toEqual([{ name: "Renamed Ltd" }]);
    d.softDeleteCompany(row.id, null);
    await flush(null);
    const [gone] = await sql("SELECT deleted_at FROM companies WHERE id = $1", [row.id]);
    expect(gone!.deleted_at).toBeTruthy();
  });

  it("field control decisions", async () => {
    const f = await import("@/modules/field-control/store");
    const rfi = f.createRfi({ org_id: org, project_id: projectId, subject: "Rebar?", question: "Which?" } as never);
    await flush(null);
    f.answerRfi(rfi.id, "T16");
    await flush(null);
    expect(await sql("SELECT status FROM rfis WHERE id = $1", [rfi.id])).toEqual([{ status: "answered" }]);
  });

  it("purchase orders: approve, send, receive", async () => {
    const p = await import("@/modules/procurement/store");
    const d = await import("@/modules/directory/store");
    const b = await import("@/modules/budget/store");
    const supplier = d.createCompany({ org_id: org, name: "Steel Co", company_type: "supplier" });
    await flush(null);
    const po = p.createPO({
      org_id: org,
      project_id: projectId,
      supplier_id: supplier.id,
      currency: "TTD",
      fx_rate: 1,
      lines: [{ description: "Bars", qty: 1, unit_price: 100, cost_code_id: b.listCostCodes()[0]!.id }],
      task_ids: [],
      expected_delivery: "2027-01-10",
    } as never);
    const { approval } = p.submitPOForApproval(po.id)!;
    await flush(null);
    const status = async () => (await sql("SELECT status FROM purchase_orders WHERE id = $1", [po.id]))[0]!.status;
    p.decideApproval({ approvalId: approval.id, decision: "approved", actor_id: "u1" });
    await flush(null);
    expect(await status()).toBe("approved");
    p.sendPO(po.id);
    await flush(null);
    expect(await status()).toBe("sent");
    const delivery = p.listDeliveries(projectId).find((x) => x.po_id === po.id)!;
    expect(await sql("SELECT id FROM deliveries WHERE id = $1", [delivery.id])).toHaveLength(1);
  });

  it("baselines and organisation settings", async () => {
    const { createBaseline } = await import("@/modules/schedule/baselines");
    const row = createBaseline(projectId, "Save check", []);
    await flush(null);
    expect(await sql("SELECT name FROM schedule_baselines WHERE id = $1", [row.id])).toHaveLength(1);
    const s = await import("@/lib/org/settings-store");
    s.updateOrgSettings(org, { display_name: "Saved Org" });
    await flush(null);
    expect(await sql("SELECT display_name FROM org_settings WHERE org_id = $1", [org])).toEqual([{ display_name: "Saved Org" }]);
  });
});

describe("the save engine", () => {
  it("keeps an edit made while another save is being written", async () => {
    const t = await import("@/modules/tasks/store");
    const a = t.createTask({ org_id: org, project_id: projectId, title: "First" });
    const b = t.createTask({ org_id: org, project_id: projectId, title: "Second" });
    await flush(null);
    const db = engineDb();
    const real = db.transaction;
    let second: Promise<void> | undefined;
    db.transaction = (fn, opts) =>
      real.call(db, async (tx) => {
        const out = await fn(tx);
        if (!second) {
          t.updateTask(b.id, { progress: 77 });
          second = flush(null);
        }
        return out;
      }, opts);
    t.updateTask(a.id, { progress: 55 });
    await flush(null);
    db.transaction = real;
    await second;
    expect(await sql("SELECT progress FROM tasks WHERE id = $1", [b.id])).toEqual([{ progress: 77 }]);
  });

  it("reports a refused save, keeps the edit and writes it later", async () => {
    const t = await import("@/modules/tasks/store");
    const a = t.createTask({ org_id: org, project_id: projectId, title: "Database down" });
    await flush(null);
    const db = engineDb();
    const real = db.transaction;
    db.transaction = async () => {
      throw new Error("connection refused");
    };
    t.updateTask(a.id, { progress: 30 });
    const failed = await flush(null).catch((e: unknown) => e);
    expect(isNotSavedError(failed)).toBe(true);
    await expect(flush(null, { live: false })).resolves.toBeUndefined();
    db.transaction = real;
    await flush(null);
    expect(await sql("SELECT progress FROM tasks WHERE id = $1", [a.id])).toEqual([{ progress: 30 }]);
  });

  it("writes only the changed fields, so another worker's edit survives", async () => {
    const t = await import("@/modules/tasks/store");
    const a = t.createTask({ org_id: org, project_id: projectId, title: "Shared", progress: 0 } as never);
    await flush(null);
    // Another worker renames the task; this one still holds the old title.
    await sql("UPDATE tasks SET title = 'Renamed elsewhere' WHERE id = $1", [a.id]);
    t.updateTask(a.id, { progress: 45 });
    await flush(null);
    expect(await sql("SELECT title, progress FROM tasks WHERE id = $1", [a.id])).toEqual([
      { title: "Renamed elsewhere", progress: 45 },
    ]);
  });
});
