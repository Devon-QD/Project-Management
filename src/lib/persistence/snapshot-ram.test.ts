import { afterEach, describe, expect, it } from "vitest";

import {
  persistGlobal,
  persistentArray,
  rehydrateContainersFromSnapshot,
} from "@/lib/persistence/state";
import {
  SQL_SOT_KEYS,
  SQL_SOT_RESIDENT_KEYS,
  TASK_CHILD_KEYS,
  evictIdleSqlSot,
  hasPendingPersistence,
  liveFlushShouldPublish,
  pruneOrphanTaskChildren,
  shouldDiffCollection,
  shouldSkipListenReload,
  sqlSotContainersHydrated,
} from "@/lib/persistence/sync";

function reset() {
  const g = globalThis as Record<symbol, unknown>;
  delete g[Symbol.for("pm-tu.persistence")];
  delete g[Symbol.for("pm-tu.persistence.sync")];
}

afterEach(reset);

describe("SQL SoT snapshot RAM", () => {
  it("keeps sql_sot collections including leftover caches", () => {
    for (const key of [
      "tasks",
      "projects",
      "documents",
      "notifications",
      "mentions",
      "task_comments",
      "task_status_events",
      "task_date_changes",
      "users",
      "user_sessions",
    ]) {
      expect(SQL_SOT_KEYS.has(key)).toBe(true);
    }
    expect(SQL_SOT_RESIDENT_KEYS.has("users")).toBe(true);
    expect(SQL_SOT_RESIDENT_KEYS.has("user_sessions")).toBe(true);
    expect(SQL_SOT_RESIDENT_KEYS.has("tasks")).toBe(false);
    expect(TASK_CHILD_KEYS.has("task_status_events")).toBe(true);
  });

  it("prunes orphan task_status_events when parent task is missing from RAM", () => {
    const g = persistGlobal();
    g.hydrationPending = true;
    const tasks = persistentArray("tasks", () => []);
    const events = persistentArray<{ id: string }>("task_status_events", () => []);
    g.snapshot = new Map([
      ["tasks", [{ id: "t-live", title: "Live" }]],
      [
        "task_status_events",
        [
          {
            id: "e-ok",
            task_id: "t-live",
            to_status: "todo",
            from_status: null,
          },
          {
            id: "e-orphan",
            task_id: "t-missing",
            to_status: "done",
            from_status: null,
          },
        ],
      ],
    ]);
    g.initialized = new Set(["tasks", "task_status_events"]);
    rehydrateContainersFromSnapshot();
    expect(tasks).toHaveLength(1);
    expect(events).toHaveLength(2);
    expect(pruneOrphanTaskChildren()).toBe(1);
    expect(events).toHaveLength(1);
    expect(events[0]?.id).toBe("e-ok");
  });

  it("does not flush-prune when tasks SoT is evicted", () => {
    const g = persistGlobal();
    g.hydrationPending = true;
    persistentArray("tasks", () => []);
    const events = persistentArray<{ id: string }>("task_status_events", () => []);
    g.snapshot = new Map([
      ["tasks", [{ id: "t1" }]],
      [
        "task_status_events",
        [{ id: "e1", task_id: "t1", to_status: "todo", from_status: null }],
      ],
    ]);
    g.initialized = new Set(["tasks", "task_status_events"]);
    rehydrateContainersFromSnapshot();
    expect(evictIdleSqlSot({ force: true })).toBe(true);
    expect(pruneOrphanTaskChildren()).toBe(-1);
    // Eviction clears SQL SoT children too once they are in SQL_SOT_KEYS.
    expect(events).toHaveLength(0);
  });

  it("shares the snapshot array with the live container", () => {
    const g = persistGlobal();
    g.hydrationPending = true;
    const rows = persistentArray("tasks", () => []);
    const source = [{ id: "t1", title: "Formwork" }];
    g.snapshot = new Map([["tasks", source]]);
    g.initialized = new Set(["tasks"]);
    rehydrateContainersFromSnapshot();
    expect(rows).toEqual(source);
    expect(g.snapshot.get("tasks")).toBe(rows);
    expect(g.hydrated.has("tasks")).toBe(true);
    expect(shouldDiffCollection("tasks")).toBe(true);
  });

  it("evicts heavy SoT without treating empty RAM as SQL deletes", () => {
    const g = persistGlobal();
    g.hydrationPending = true;
    const tasks = persistentArray("tasks", () => []);
    const users = persistentArray("users", () => []);
    g.snapshot = new Map([
      ["tasks", [{ id: "t1" }]],
      ["users", [{ id: "u1", email: "a@b.c" }]],
    ]);
    g.initialized = new Set(["tasks", "users"]);
    rehydrateContainersFromSnapshot();
    expect(tasks).toHaveLength(1);
    expect(evictIdleSqlSot({ force: true })).toBe(true);
    expect(tasks).toHaveLength(0);
    expect(g.hydrated.has("tasks")).toBe(false);
    expect(g.sotEvicted.has("tasks")).toBe(true);
    expect(shouldDiffCollection("tasks")).toBe(false);
    expect(g.hydrated.has("users")).toBe(true);
    expect(g.sotEvicted.has("users")).toBe(false);
    expect(shouldDiffCollection("users")).toBe(true);
    expect(users).toHaveLength(1);
  });

  it("does not treat an evicted snapshot miss as a hydrated empty collection", () => {
    const g = persistGlobal();
    g.hydrationPending = true;
    const tasks = persistentArray("tasks", () => []);
    const projects = persistentArray("projects", () => []);
    g.snapshot = new Map([
      ["tasks", [{ id: "t1" }]],
      ["projects", [{ id: "p1", code: "CHAG-01" }]],
    ]);
    g.initialized = new Set(["tasks", "projects"]);
    rehydrateContainersFromSnapshot();
    expect(projects).toHaveLength(1);
    expect(evictIdleSqlSot({ force: true })).toBe(true);
    expect(tasks).toHaveLength(0);
    expect(projects).toHaveLength(0);
    expect(shouldSkipListenReload()).toBe(true);
    expect(sqlSotContainersHydrated()).toBe(false);
    rehydrateContainersFromSnapshot();
    expect(g.sotEvicted.has("projects")).toBe(true);
    expect(g.hydrated.has("projects")).toBe(false);
    expect(projects).toHaveLength(0);
    expect(sqlSotContainersHydrated()).toBe(false);
    g.snapshot = new Map([
      ["tasks", [{ id: "t1" }]],
      ["projects", [{ id: "p1", code: "CHAG-01" }]],
    ]);
    rehydrateContainersFromSnapshot();
    expect(projects).toHaveLength(1);
    expect(g.sotEvicted.has("projects")).toBe(false);
    expect(sqlSotContainersHydrated()).toBe(true);
    expect(shouldSkipListenReload()).toBe(false);
  });

  it("does not treat idle persist ticks as live publishes", () => {
    expect(liveFlushShouldPublish({ live: false })).toBe(false);
    expect(liveFlushShouldPublish()).toBe(true);
    expect(hasPendingPersistence()).toBe(false);
  });
});
