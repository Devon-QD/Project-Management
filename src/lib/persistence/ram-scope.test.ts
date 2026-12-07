/**
 * What a worker holds in RAM (1.48.0):
 * - a deleted project's schedule stays in SQL, untouched, and out of RAM;
 * - the kept rows keep their order through the renumbering that follows;
 * - compact rows and byte copies of wide JSON (an en dash in a name) save
 *   exactly what they saved before and never look like an edit.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it, vi } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pmtu-ram-scope-"));
process.env.PM_TU_DATA_DIR = dir;
delete process.env.DATABASE_URL;

/** Simulates a process restart: drop every process-global and module. */
async function restart() {
  const g = globalThis as Record<symbol, unknown>;
  const db = (await g[Symbol.for("pm-tu.db")]) as { close(): Promise<void> } | undefined;
  const sync = g[Symbol.for("pm-tu.persistence.sync")] as { timer?: NodeJS.Timeout } | undefined;
  if (sync?.timer) clearInterval(sync.timer);
  await db?.close();
  for (const key of ["pm-tu.db", "pm-tu.persistence", "pm-tu.persistence.sync", "pm-tu.secrets.key"]) {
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
    },
  });
  return sync;
}

afterAll(async () => {
  await restart();
  fs.rmSync(dir, { recursive: true, force: true });
});

const creator = { id: "u1", name: "Tester" };

type SqlTask = { id: string; title: string; sort_order: number };

describe("worker RAM scope", () => {
  it("keeps a deleted project's schedule in SQL only, and the kept rows in order", async () => {
    let sync = await boot();
    let projects = await import("@/modules/projects/store");
    let tasks = await import("@/modules/tasks/store");
    const keep = projects.createProjectFromWizard({ org_id: "org", name: "Kept", creator }).project;
    const gone = projects.createProjectFromWizard({ org_id: "org", name: "Gone", creator }).project;
    // Interleaved, so the kept rows have gaps in sort_order once the others leave.
    const kept: string[] = [];
    const left: string[] = [];
    for (let i = 0; i < 4; i++) {
      left.push(tasks.createTask({ org_id: "org", project_id: gone.id, title: `Gone ${i}` }).id);
      kept.push(tasks.createTask({ org_id: "org", project_id: keep.id, title: `Kept ${i} – level ${i}` }).id);
    }
    tasks.setTaskDependencies(kept[1]!, [{ depends_on_task_id: kept[0]!, type: "FS", lag_days: 0 }]);
    tasks.setTaskDependencies(left[1]!, [{ depends_on_task_id: left[0]!, type: "FS", lag_days: 0 }]);
    tasks.addComment({ task_id: left[2]!, author_id: "u1", author_name: "Tester", body: "Gone note" });
    tasks.addComment({ task_id: kept[2]!, author_id: "u1", author_name: "Tester", body: "Kept note" });
    await sync.flushPersistence(null);
    projects.softDeleteProject(gone.id);
    await sync.flushPersistence(null);

    const sqlRows = async (projectId: string) => {
      const db = sync.persistenceDb()!;
      const t = await db.query<SqlTask>(
        // deleted_at left out: boot marks a deleted project's tasks deleted (older fix-up).
        "SELECT id, title, sort_order FROM tasks WHERE project_id = $1 ORDER BY sort_order, id",
        [projectId]
      );
      const d = await db.query(
        "SELECT d.* FROM task_dependencies d JOIN tasks t ON t.id = d.task_id WHERE t.project_id = $1 ORDER BY d.task_id, d.position",
        [projectId]
      );
      const c = await db.query(
        "SELECT c.id, c.body FROM task_comments c JOIN tasks t ON t.id = c.task_id WHERE t.project_id = $1 ORDER BY c.id",
        [projectId]
      );
      return { tasks: t.rows, deps: d.rows, comments: c.rows };
    };
    const goneBefore = await sqlRows(gone.id);
    expect(goneBefore.tasks).toHaveLength(4);
    expect(goneBefore.deps).toHaveLength(1);
    expect(goneBefore.comments).toHaveLength(1);

    await restart();
    sync = await boot();
    projects = await import("@/modules/projects/store");
    tasks = await import("@/modules/tasks/store");
    const { persistGlobal } = await import("@/lib/persistence/state");
    const ram = (key: string) =>
      persistGlobal().containers.get(key)!.value as unknown as { id: string; task_id?: string; project_id?: string }[];

    // RAM: only the kept project's rows, in the order they were made.
    expect(ram("tasks").some((t) => t.project_id === gone.id)).toBe(false);
    expect(ram("task_dependencies").some((d) => left.includes(d.task_id!))).toBe(false);
    expect(ram("task_comments").map((c) => c.task_id)).not.toContain(left[2]);
    expect(tasks.getTaskIncludingDeleted(left[0]!)).toBeNull();
    const order = tasks.listTasks(keep.id).map((t) => t.title);
    expect(order).toEqual(["Kept 0 – level 0", "Kept 1 – level 1", "Kept 2 – level 2", "Kept 3 – level 3"]);
    expect(tasks.getTask(kept[1]!)?.dependencies).toEqual([
      expect.objectContaining({ depends_on_task_id: kept[0], type: "FS" }),
    ]);

    // SQL: the deleted project's rows exactly as they were.
    expect(await sqlRows(gone.id)).toEqual(goneBefore);
    // The boot save renumbered the kept rows without reordering them.
    const keptSql = (await sqlRows(keep.id)).tasks;
    expect(keptSql.map((t) => t.id)).toEqual(kept);

    // A later save of one row cannot jump it ahead of the others.
    tasks.updateTask(kept[3]!, { progress: 50 });
    await sync.flushPersistence(null);
    await restart();
    sync = await boot();
    tasks = await import("@/modules/tasks/store");
    expect(tasks.listTasks(keep.id).map((t) => t.title)).toEqual(order);
    expect(tasks.getTask(kept[3]!)?.progress).toBe(50);
    expect((await sqlRows(gone.id)).tasks).toEqual(goneBefore.tasks);
  }, 60_000);

  it("never takes an unchanged row with wide characters for an edit", async () => {
    await restart();
    let sync = await boot();
    const projects = await import("@/modules/projects/store");
    let tasks = await import("@/modules/tasks/store");
    const project = projects.createProjectFromWizard({ org_id: "org", name: "Wide – names", creator }).project;
    const a = tasks.createTask({ org_id: "org", project_id: project.id, title: "Pour slab – zone A → B" });
    const b = tasks.createTask({ org_id: "org", project_id: project.id, title: "Plain ascii" });
    await sync.flushPersistence(null);
    await restart();
    sync = await boot();
    tasks = await import("@/modules/tasks/store");
    const { touch } = await import("@/lib/persistence/state");
    const { queryAuditLog } = await import("@/lib/audit/query");
    const updates = async () => (await queryAuditLog({ entityType: "task", action: "task.update" })).total;
    const before = await updates();
    // Reads and a touch with no change: nothing to write.
    tasks.listTasks(project.id);
    touch("tasks");
    await sync.flushPersistence(null);
    expect(await updates()).toBe(before);
    // A real edit of the wide row is seen and saved, once.
    tasks.updateTask(a.id, { title: "Pour slab – zone A → C" });
    await sync.flushPersistence(null);
    expect(await updates()).toBe(before + 1);
    tasks.updateTask(b.id, { title: "Plain ascii – now wide" });
    await sync.flushPersistence(null);
    expect(await updates()).toBe(before + 2);
    await restart();
    await boot();
    tasks = await import("@/modules/tasks/store");
    expect(tasks.getTask(a.id)?.title).toBe("Pour slab – zone A → C");
    expect(tasks.getTask(b.id)?.title).toBe("Plain ascii – now wide");
  }, 60_000);

  it("bumps a generation per project on each save, and boot forces a full reload", async () => {
    await restart();
    let sync = await boot();
    const projects = await import("@/modules/projects/store");
    const tasks = await import("@/modules/tasks/store");
    const a = projects.createProjectFromWizard({ org_id: "org", name: "Gen A", creator }).project;
    const b = projects.createProjectFromWizard({ org_id: "org", name: "Gen B", creator }).project;
    const ta = tasks.createTask({ org_id: "org", project_id: a.id, title: "A1" });
    tasks.createTask({ org_id: "org", project_id: b.id, title: "B1" });
    await sync.flushPersistence(null);
    const gens = async () => {
      const res = await sync.persistenceDb()!.query<{ key: string; gen: string | number }>(
        "SELECT key, gen FROM collection_generations WHERE key = 'tasks' OR key LIKE 'tasks@%'"
      );
      return Object.fromEntries(res.rows.map((r) => [r.key, Number(r.gen)]));
    };
    const g1 = await gens();
    expect(g1[`tasks@${a.id}`]).toBeGreaterThan(0);
    expect(g1[`tasks@${b.id}`]).toBeGreaterThan(0);
    tasks.updateTask(ta.id, { progress: 30 });
    await sync.flushPersistence(null);
    const g2 = await gens();
    expect(g2.tasks).toBe(g1.tasks! + 1);
    expect(g2[`tasks@${a.id}`]).toBe(g1[`tasks@${a.id}`]! + 1);
    expect(g2[`tasks@${b.id}`]).toBe(g1[`tasks@${b.id}`]);
    // A boot may rewrite rows anywhere: the no-project counter moves too.
    await restart();
    sync = await boot();
    const g3 = await gens();
    expect(g3["tasks@"]).toBeGreaterThan(g2["tasks@"] ?? 0);
  }, 60_000);
});
