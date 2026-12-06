import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it, vi } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pmtu-atomic-"));
process.env.PM_TU_DATA_DIR = dir;
delete process.env.DATABASE_URL;

async function restart() {
  const g = globalThis as Record<symbol, unknown>;
  const db = (await g[Symbol.for("pm-tu.db")]) as
    { close(): Promise<void> } | undefined;
  const sync = g[Symbol.for("pm-tu.persistence.sync")] as
    { timer?: NodeJS.Timeout } | undefined;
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
}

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
  const { getDb } = await import("@/lib/persistence/db");
  return { sync, db: await getDb() };
}

afterAll(async () => {
  await restart();
  fs.rmSync(dir, { recursive: true, force: true });
});

const actor = {
  actor_id: "u1",
  actor_name: "Tester",
  actor_email: null,
  actor_role: null,
  org_id: "org",
  ip: null,
  user_agent: null,
  session_id: null,
  request_id: null,
};

async function countTasks(
  db: { query<T>(sql: string, p?: unknown[]): Promise<{ rows: T[] }> },
  projectId: string
) {
  const { rows } = await db.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM tasks WHERE project_id = $1",
    [projectId]
  );
  return rows[0]!.n;
}

describe("commitRamChange (1.27.0 atomic import writes)", { timeout: 120_000 }, () => {
  it("writes a large change in one transaction with batched statements", async () => {
    const { sync, db } = await boot();
    const projects = await import("@/modules/projects/store");
    const tasks = await import("@/modules/tasks/store");
    const { project } = projects.createProjectFromWizard({
      org_id: "org",
      name: "Atomic",
      creator: { id: "u1", name: "Tester" },
    });
    await sync.flushPersistence();
    const ids = Array.from({ length: 3000 }, () => crypto.randomUUID());
    const progress: number[] = [];
    await sync.commitRamChange(
      () =>
        tasks.createTasksBulk(
          ids.map((id, i) => ({
            id,
            org_id: "org",
            project_id: project.id,
            title: `T${i}`,
            wbs_code: String(i + 1),
            dependencies:
              i > 0 ? [{ depends_on_task_id: ids[i - 1]!, type: "FS", lag_days: 1 }] : [],
          }))
        ),
      { actor, onProgress: (d) => progress.push(d) }
    );
    expect(await countTasks(db, project.id)).toBe(3000);
    const { rows } = await db.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM task_dependencies WHERE task_id = ANY($1::text[])",
      [ids]
    );
    expect(rows[0]!.n).toBe(2999);
    expect(progress.at(-1)).toBeGreaterThanOrEqual(3000);
    // Nothing left dirty: a normal flush has nothing to write.
    expect(sync.hasPendingPersistence()).toBe(true); // touched, not dirty rows
    await sync.flushPersistence();
    expect(sync.hasPendingPersistence()).toBe(false);

    // Edit a few in place through the batched path (moves + field updates).
    tasks.updateTasksBulk(
      ids.slice(0, 5).map((id) => ({ id, patch: { title: "Renamed" } }))
    );
    await sync.flushPersistence();
    const renamed = await db.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM tasks WHERE title = 'Renamed' AND project_id = $1",
      [project.id]
    );
    expect(renamed.rows[0]!.n).toBe(5);
  });

  it("cancel rolls back SQL and puts RAM back", async () => {
    const { sync, db } = await import("@/lib/persistence/sync").then(
      async (sync) => ({
        sync,
        db: await (await import("@/lib/persistence/db")).getDb(),
      })
    );
    const projects = await import("@/modules/projects/store");
    const tasks = await import("@/modules/tasks/store");
    const project = projects.listProjects().find((p) => p.name === "Atomic")!;
    const before = tasks.listTasks(project.id);
    const first = before[0]!;
    const firstDeps = JSON.stringify(first.dependencies);
    const sqlBefore = await countTasks(db, project.id);
    const ac = new AbortController();
    const newIds = Array.from({ length: 2000 }, () => crypto.randomUUID());
    await expect(
      sync.commitRamChange(
        () => {
          tasks.updateTasksBulk([
            {
              id: first.id,
              patch: { title: "Changed", dependencies: [] },
            },
          ]);
          return tasks.createTasksBulk(
            newIds.map((id, i) => ({
              id,
              org_id: "org",
              project_id: project.id,
              title: `N${i}`,
              wbs_code: `9.${i + 1}`,
              dependencies: [{ depends_on_task_id: first.id, type: "FS", lag_days: 0 }],
            }))
          );
        },
        {
          actor,
          // Cancel after the first batch has been sent.
          onProgress: () => ac.abort(),
          signal: ac.signal,
        }
      )
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(await countTasks(db, project.id)).toBe(sqlBefore);
    const after = tasks.listTasks(project.id);
    expect(after.length).toBe(before.length);
    const again = tasks.getTask(first.id)!;
    expect(again.title).toBe(first.title);
    expect(JSON.stringify(again.dependencies)).toBe(firstDeps);
    // RAM matches SQL again: a normal flush writes nothing new.
    await sync.flushPersistence();
    expect(await countTasks(db, project.id)).toBe(sqlBefore);
    const titles = await db.query<{ title: string }>(
      "SELECT title FROM tasks WHERE id = $1",
      [first.id]
    );
    expect(titles.rows[0]!.title).toBe(first.title);
  });

  it("a failing statement rolls back everything", async () => {
    const sync = await import("@/lib/persistence/sync");
    const db = await (await import("@/lib/persistence/db")).getDb();
    const projects = await import("@/modules/projects/store");
    const tasks = await import("@/modules/tasks/store");
    const project = projects.listProjects().find((p) => p.name === "Atomic")!;
    const sqlBefore = await countTasks(db, project.id);
    const ramBefore = tasks.listTasks(project.id).length;
    // A parent that does not exist anywhere violates tasks_parent_id_fkey.
    await expect(
      sync.commitRamChange(
        () => {
          tasks.createTasksBulk([
            {
              id: crypto.randomUUID(),
              org_id: "org",
              project_id: project.id,
              title: "Good",
              wbs_code: "8.1",
            },
          ]);
          const bad = tasks.createTask({
            org_id: "org",
            project_id: project.id,
            title: "Bad",
          });
          tasks.updateTasksBulk([
            { id: bad.id, patch: { parent_id: "no-such-task" } },
          ]);
        },
        { actor }
      )
    ).rejects.toThrow();
    expect(await countTasks(db, project.id)).toBe(sqlBefore);
    expect(tasks.listTasks(project.id).length).toBe(ramBefore);
  });

  it("keeps the committed rows across a restart", async () => {
    const ids = await (async () => {
      const tasks = await import("@/modules/tasks/store");
      const projects = await import("@/modules/projects/store");
      const project = projects.listProjects().find((p) => p.name === "Atomic")!;
      return { project: project.id, n: tasks.listTasks(project.id).length };
    })();
    await restart();
    await boot();
    const tasks = await import("@/modules/tasks/store");
    expect(tasks.listTasks(ids.project).length).toBe(ids.n);
    const withDeps = tasks
      .listTasks(ids.project)
      .filter((t) => (t.dependencies ?? []).length > 0);
    expect(withDeps.length).toBe(2999);
  });
});
