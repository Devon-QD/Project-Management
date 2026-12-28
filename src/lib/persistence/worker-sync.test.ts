/**
 * What one server worker shows while another worker saves (1.57.1): a reload
 * must never put older rows over newer ones, or over an edit made here while
 * it was reading, and a check covers everything saved before it was asked for.
 *
 * The other worker is played by SQL on the same database: it changes the rows
 * and raises the generations in one transaction, as a real one does.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import type { Db, Queryable } from "@/lib/persistence/db";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pmtu-worker-sync-"));
process.env.PM_TU_DATA_DIR = dir;
delete process.env.DATABASE_URL;

type SyncInternals = {
  db: Db;
  timer: NodeJS.Timeout | null;
  loadedGen: Map<string, number>;
  loadedProjectGen: Map<string, Map<string, number>>;
};
const internals = () =>
  (globalThis as unknown as Record<symbol, SyncInternals>)[Symbol.for("pm-tu.persistence.sync")]!;

let sync: typeof import("@/lib/persistence/sync");
let tasks: typeof import("@/modules/tasks/store");
let sessions: typeof import("@/lib/auth/user-sessions");
let real: Db;
let projectId: string;
let userId: string;
let orgId: string;

beforeAll(async () => {
  sync = await import("@/lib/persistence/sync");
  await sync.bootPersistence({
    onHydrated: async () => {
      (await import("@/lib/persistence/reference")).registerReferenceData();
      await import("@/lib/auth/local-users");
      await import("@/lib/auth/user-sessions");
      await import("@/modules/projects/store");
      await import("@/modules/tasks/store");
    },
  });
  tasks = await import("@/modules/tasks/store");
  sessions = await import("@/lib/auth/user-sessions");
  const user = (await import("@/lib/auth/local-users")).getLocalUser("d3serv@outlook.com")!;
  userId = user.id;
  orgId = user.org_id;
  const projects = await import("@/modules/projects/store");
  projectId = projects.createProjectFromWizard({
    org_id: "org",
    name: "Two workers",
    creator: { id: "u1", name: "Tester" },
  }).project.id;
  await sync.flushPersistence(null);
  if (internals().timer) clearInterval(internals().timer!);
  real = internals().db;
}, 60_000);

/** The engine reads generations only on Postgres; the queries are the same. */
function asPostgres(query: Db["query"] = real.query) {
  internals().db = { ...real, kind: "pg", query } as Db;
}

afterEach(() => {
  internals().db = real;
});

afterAll(async () => {
  await real.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

function newTask(title: string) {
  return tasks.createTask({ org_id: "org", project_id: projectId, title }).id;
}

/** A save on another worker. */
async function elsewhere(write: (tx: Queryable) => Promise<unknown>, keys: string[]) {
  await real.transaction(async (tx) => {
    await write(tx);
    await tx.query(
      `INSERT INTO collection_generations (key, gen) SELECT k, 1 FROM unnest($1::text[]) AS k
       ON CONFLICT (key) DO UPDATE SET gen = collection_generations.gen + 1`,
      [keys]
    );
  });
}

const renameElsewhere = (id: string, title: string) =>
  elsewhere(
    (tx) => tx.query("UPDATE tasks SET title = $2 WHERE id = $1", [id, title]),
    ["tasks", `tasks@${projectId}`]
  );

const storedTitle = async (id: string) =>
  (await real.query<{ title: string }>("SELECT title FROM tasks WHERE id = $1", [id])).rows[0]!.title;

/** Holds the first read of the tasks table after its rows were read. */
function holdFirstTaskRead() {
  let release!: () => void;
  let reached!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const read = new Promise<void>((r) => (reached = r));
  let held = false;
  const query = (async (text: string, params?: unknown[]) => {
    const res = await real.query(text, params);
    if (!held && /^SELECT (r\.)?\* FROM "?tasks"?( |$)/.test(text)) {
      held = true;
      reached();
      await gate;
    }
    return res;
  }) as Db["query"];
  return { query, read, release };
}

describe.each([
  ["one project's rows", false],
  ["the whole collection", true],
])("a reload of %s", (_name, whole) => {
  const reload = () => sync.reloadSqlCollections(new Set(["tasks"]), { force: true, listen: true });
  /** Without per-project counts the engine reloads every row. */
  const setUp = () => {
    if (whole) internals().loadedProjectGen.delete("tasks");
  };

  it("does not put older rows over a newer reload's", async () => {
    const id = newTask("Pour slab");
    await sync.flushPersistence(null);
    const slow = holdFirstTaskRead();
    asPostgres(slow.query);
    await renameElsewhere(id, "Second");
    setUp();
    const first = reload();
    await slow.read;
    await renameElsewhere(id, "Third");
    await reload();
    expect(tasks.getTask(id)!.title).toBe("Third");
    slow.release();
    await first;
    expect(tasks.getTask(id)!.title).toBe("Third");
  });

  it("does not drop an edit made here while it was reading", async () => {
    const id = newTask("Formwork");
    const other = newTask("Rebar");
    await sync.flushPersistence(null);
    const slow = holdFirstTaskRead();
    asPostgres(slow.query);
    await renameElsewhere(other, "Rebar, level 2");
    setUp();
    const first = reload();
    await slow.read;
    tasks.updateTask(id, { title: "Formwork, level 2" });
    slow.release();
    await first;
    expect(tasks.getTask(id)!.title).toBe("Formwork, level 2");
    await sync.flushPersistence(null);
    expect(await storedTitle(id)).toBe("Formwork, level 2");
  });

  it("does not undo an edit saved here while it was reading", async () => {
    const id = newTask("Strike props");
    const other = newTask("Cure");
    await sync.flushPersistence(null);
    const slow = holdFirstTaskRead();
    asPostgres(slow.query);
    await renameElsewhere(other, "Cure 7 days");
    setUp();
    const first = reload();
    await slow.read;
    tasks.updateTask(id, { title: "Strike props day 14" });
    await sync.flushPersistence(null);
    slow.release();
    await first;
    expect(tasks.getTask(id)!.title).toBe("Strike props day 14");
    expect(tasks.getTask(other)!.title).toBe("Cure 7 days");
    // Any later save of tasks must not write the old title back.
    tasks.updateTask(other, { title: "Cure 28 days" });
    await sync.flushPersistence(null);
    expect(await storedTitle(id)).toBe("Strike props day 14");
  });
});

describe("the check each request makes", () => {
  const session = (sid: string) => ({
    sid, org_id: orgId, sub: userId, email: "t@example.com", mfa_ok: true,
    iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600,
  }) as never;
  const meta = { ip: null, user_agent: null };
  const revokeElsewhere = (sid: string) =>
    elsewhere((tx) => tx.query("UPDATE user_sessions SET revoked_at = now() WHERE sid = $1", [sid]), ["user_sessions"]);

  it("sees a save made right after the last check", async () => {
    const id = newTask("Backfill");
    await sync.flushPersistence(null);
    asPostgres();
    await sync.refreshStaleCollections();
    await renameElsewhere(id, "Backfill north");
    await sync.refreshStaleCollections();
    expect(tasks.getTask(id)!.title).toBe("Backfill north");
  });

  it("does not join a check that read before the save", async () => {
    const id = newTask("Survey");
    const other = newTask("Setting out");
    await sync.flushPersistence(null);
    const slow = holdFirstTaskRead();
    asPostgres(slow.query);
    await renameElsewhere(other, "Setting out grid");
    const early = sync.refreshStaleCollections();
    await slow.read;
    await renameElsewhere(id, "Survey 2");
    const late = sync.refreshStaleCollections();
    slow.release();
    await Promise.all([early, late]);
    expect(tasks.getTask(id)!.title).toBe("Survey 2");
  });

  it("sees a sign-out made elsewhere while this worker has unsaved sessions", async () => {
    const [mine, theirs] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
    sessions.recordSessionStart(session(mine), { ...meta, remember: false });
    sessions.recordSessionStart(session(theirs), { ...meta, remember: false });
    await sync.flushPersistence(null);
    asPostgres();
    await sync.refreshStaleCollections();
    const third = "33333333-3333-4333-8333-333333333333";
    sessions.recordSessionStart(session(third), { ...meta, remember: false });
    await revokeElsewhere(theirs);
    await sync.refreshStaleCollections();
    expect(sessions.getUserSession(theirs)!.revoked_at).not.toBeNull();
    expect(sessions.getUserSession(third)).not.toBeNull();
    expect(sessions.touchSession(session(theirs), meta)).toBe(false);
  });

  it("is not skipped because another collection was just reloaded", async () => {
    const id = newTask("Drainage");
    await sync.flushPersistence(null);
    asPostgres();
    await sync.reloadSqlCollections(new Set(["users"]), { force: true });
    await renameElsewhere(id, "Drainage run 2");
    await sync.reloadSqlCollections(new Set(["tasks"]));
    expect(tasks.getTask(id)!.title).toBe("Drainage run 2");
  });
});

describe("an edit whose store does not name what it changed", () => {
  it("is saved before a reload, not replaced by it", async () => {
    const { persistGlobal } = await import("@/lib/persistence/state");
    const id = newTask("Kerbs");
    const other = newTask("Paving");
    await sync.flushPersistence(null);
    asPostgres();
    await renameElsewhere(other, "Paving, phase 2");
    // As daily logs, photos, documents and timesheets do: change, then kick().
    (tasks.getTask(id) as { title: string }).title = "Kerbs, phase 2";
    persistGlobal().kick!();
    await sync.reloadSqlCollections(new Set(["tasks"]), { force: true, listen: true });
    expect(tasks.getTask(id)!.title).toBe("Kerbs, phase 2");
    await sync.refreshStaleCollections();
    expect(tasks.getTask(id)!.title).toBe("Kerbs, phase 2");
    expect(tasks.getTask(other)!.title).toBe("Paving, phase 2");
    expect(await storedTitle(id)).toBe("Kerbs, phase 2");
  });

  it("does not stop reloads once it is saved", async () => {
    const { persistGlobal } = await import("@/lib/persistence/state");
    const id = newTask("Drains");
    persistGlobal().kick!();
    await sync.flushPersistence(null);
    asPostgres();
    await renameElsewhere(id, "Drains, phase 2");
    await sync.reloadSqlCollections(new Set(["tasks"]), { force: true, listen: true });
    expect(tasks.getTask(id)!.title).toBe("Drains, phase 2");
  });
});

it("keeps an event recorded here while another worker records its own", async () => {
  const events = await import("@/lib/events/store");
  events.emitDomainEvent({ org_id: orgId, event_key: "a", entity_type: "task" });
  await sync.flushPersistence(null);
  asPostgres();
  await elsewhere(async () => {}, ["domain_events"]);
  const mine = events.emitDomainEvent({ org_id: orgId, event_key: "b", entity_type: "task" });
  await sync.refreshStaleCollections();
  expect(events.listDomainEvents(orgId).map((e) => e.id)).toContain(mine.id);
  const stored = await real.query("SELECT id FROM domain_events WHERE id = $1", [mine.id]);
  expect(stored.rows).toHaveLength(1);
});
