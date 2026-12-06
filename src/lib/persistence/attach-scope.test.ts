/**
 * Reloads re-attach promoted child rows only for the parents they touch, and
 * a collection no store has opened stops looking evicted once its rows are
 * in the snapshot (1.30.1).
 */
import { afterEach, describe, expect, it } from "vitest";

import {
  attachPromotedChildren,
  clearEvictionOfUnopened,
  persistGlobal,
  persistentArray,
  rehydrateContainersFromSnapshot,
} from "@/lib/persistence/state";

function reset() {
  const g = globalThis as Record<symbol, unknown>;
  delete g[Symbol.for("pm-tu.persistence")];
  delete g[Symbol.for("pm-tu.persistence.sync")];
}

afterEach(reset);

type Row = Record<string, unknown>;

function setup() {
  const g = persistGlobal();
  g.hydrationPending = true;
  g.snapshot = new Map<string, Row[]>([
    ["tasks", [{ id: "t1", title: "Pour" }]],
    ["task_dependencies", [{ id: "d1", task_id: "t1", depends_on_task_id: "t0", type: "FS", lag_days: 0 }]],
    ["purchase_requests", [{ id: "pr1" }]],
    ["purchase_request_items", [{ id: "i1", pr_id: "pr1", description: "Rebar" }]],
  ]);
  for (const key of g.snapshot.keys()) g.initialized.add(key);
  // Parents first: a child collection opening attaches to open parents.
  const tasks = persistentArray<Row>("tasks", () => []);
  const prs = persistentArray<Row>("purchase_requests", () => []);
  const deps = persistentArray<Row>("task_dependencies", () => []);
  const items = persistentArray<Row>("purchase_request_items", () => []);
  return { g, tasks, deps, prs, items };
}

describe("promoted children re-attach", () => {
  it("attaches children when a parent or child collection opens", () => {
    const { tasks, prs } = setup();
    expect(tasks[0]!.dependencies).toMatchObject([
      { id: "d1", depends_on_task_id: "t0", type: "FS", lag_days: 0 },
    ]);
    expect((prs[0]!.items as Row[])[0]!.description).toBe("Rebar");
  });

  it("rebuilds only the parents of the collections named", () => {
    const { tasks, deps, prs, items } = setup();
    // Changed under the read model, as a reload of another table would find it.
    items.push({ id: "i2", pr_id: "pr1", description: "Mesh" });
    deps.push({ id: "d2", task_id: "t1", depends_on_task_id: "t9", type: "SS", lag_days: 2 });

    attachPromotedChildren(new Set(["task_dependencies"]));
    expect((tasks[0]!.dependencies as Row[]).map((d) => d.id)).toEqual(["d1", "d2"]);
    expect((prs[0]!.items as Row[]).map((i) => i.id)).toEqual(["i1"]);

    attachPromotedChildren(new Set(["purchase_requests"]));
    expect((prs[0]!.items as Row[]).map((i) => i.id)).toEqual(["i1", "i2"]);

    // No keys: every parent, as before.
    items.splice(0, items.length);
    deps.splice(0, deps.length);
    attachPromotedChildren();
    expect(prs[0]!.items).toEqual([]);
    expect(tasks[0]!.dependencies).toEqual([]);
  });

  it("a scoped reload re-attaches the reloaded parent's children", () => {
    const { g, tasks } = setup();
    g.snapshot!.set("tasks", [{ id: "t1", title: "Pour" }, { id: "t2", title: "Cure" }]);
    rehydrateContainersFromSnapshot(new Set(["tasks"]));
    expect(tasks.map((t) => t.id)).toEqual(["t1", "t2"]);
    expect((tasks[0]!.dependencies as Row[]).length).toBe(1);
    expect(tasks[1]!.dependencies).toEqual([]);
  });
});

describe("clearEvictionOfUnopened", () => {
  it("clears the mark only for unopened keys whose rows are loaded", () => {
    const { g } = setup();
    g.snapshot!.set("notifications", []);
    g.sotEvicted.add("notifications"); // reloaded, never opened here
    g.sotEvicted.add("mentions"); // not reloaded
    g.sotEvicted.add("tasks"); // opened: rehydrate owns its mark
    clearEvictionOfUnopened(["notifications", "mentions", "tasks"]);
    expect(g.sotEvicted.has("notifications")).toBe(false);
    expect(g.sotEvicted.has("mentions")).toBe(true);
    expect(g.sotEvicted.has("tasks")).toBe(true);
  });

  it("does nothing before a snapshot exists", () => {
    const g = persistGlobal();
    g.sotEvicted.add("notifications");
    clearEvictionOfUnopened(["notifications"]);
    expect(g.sotEvicted.has("notifications")).toBe(true);
  });
});
