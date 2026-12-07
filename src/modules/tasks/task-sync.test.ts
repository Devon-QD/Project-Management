import { describe, expect, it } from "vitest";

import { firstRowEndingAfter, firstRowStartingAt } from "@/hooks/use-virtual-rows";
import { waitingOnLabel } from "@/modules/tasks/dependencies";
import type { Task } from "@/modules/tasks/store";
import {
  TASK_SYNC_BUCKETS,
  changedBuckets,
  hashValue,
  mergeTaskBuckets,
  packTasks,
  taskBucket,
  taskBucketHashes,
  unpackTasks,
} from "@/modules/tasks/task-sync";

function task(id: string, extra: Partial<Task> = {}): Task {
  return {
    id,
    project_id: "p1",
    title: `Task ${id}`,
    status: "todo",
    progress: 0,
    version: 1,
    start_date: "2026-12-01",
    end_date: "2026-12-05",
    parent_id: null,
    description: null,
    dependencies: [],
    ...extra,
  } as unknown as Task;
}

describe("task sync check values (1.47.0)", () => {
  it("ignore key order and null vs missing fields", () => {
    expect(hashValue({ b: 1, a: [{ y: null, x: "s" }], c: null })).toBe(
      hashValue({ a: [{ x: "s" }], b: 1 })
    );
    expect(hashValue({ a: 1 })).not.toBe(hashValue({ a: 2 }));
    expect(hashValue({ a: "1" })).not.toBe(hashValue({ a: 1 }));
    expect(hashValue({ a: "x", b: "y" })).not.toBe(hashValue({ a: "xy" }));
    expect(hashValue([1, [2]])).not.toBe(hashValue([[1], 2]));
    const a = task("t1");
    const reordered = Object.fromEntries(Object.entries(a).reverse()) as unknown as Task;
    expect(taskBucketHashes([a])).toEqual(taskBucketHashes([reordered]));
  });

  it("give one value per bucket, independent of list order", () => {
    const list = Array.from({ length: 600 }, (_, i) => task(`id-${i}`));
    const hashes = taskBucketHashes(list);
    expect(hashes).toHaveLength(TASK_SYNC_BUCKETS);
    expect(taskBucketHashes([...list].reverse())).toEqual(hashes);
    expect(changedBuckets(hashes, hashes)).toEqual([]);
  });

  it("change in the bucket of an edited, added or removed task only", () => {
    const list = Array.from({ length: 300 }, (_, i) => task(`id-${i}`));
    const before = taskBucketHashes(list);
    const edited = list.map((t) => (t.id === "id-7" ? { ...t, progress: 50 } : t));
    expect(changedBuckets(taskBucketHashes(edited), before)).toEqual([taskBucket("id-7")]);
    const added = [...list, task("new-1")];
    expect(changedBuckets(taskBucketHashes(added), before)).toEqual([taskBucket("new-1")]);
    const removed = list.filter((t) => t.id !== "id-9");
    expect(changedBuckets(taskBucketHashes(removed), before)).toEqual([taskBucket("id-9")]);
  });

  it("ask for everything when the browser sends nothing usable", () => {
    const hashes = taskBucketHashes([task("a")]);
    expect(changedBuckets(hashes, [])).toHaveLength(TASK_SYNC_BUCKETS);
    expect(changedBuckets(hashes, ["x"])).toHaveLength(TASK_SYNC_BUCKETS);
  });

  it("merge the server's rows: edits in place, new ones last, gone ones dropped", () => {
    const list = Array.from({ length: 300 }, (_, i) => task(`id-${i}`));
    const server = list
      .filter((t) => t.id !== "id-9")
      .map((t) => (t.id === "id-7" ? { ...t, progress: 50 } : t))
      .concat(task("new-1"));
    const buckets = changedBuckets(taskBucketHashes(server), taskBucketHashes(list));
    const wanted = new Set(buckets);
    const rows = server.filter((t) => wanted.has(taskBucket(t.id)));
    expect(rows.length).toBeLessThan(20);
    const merged = mergeTaskBuckets(list, buckets, rows);
    expect(taskBucketHashes(merged)).toEqual(taskBucketHashes(server));
    expect(merged.findIndex((t) => t.id === "id-7")).toBe(7);
    expect(merged.find((t) => t.id === "id-7")?.progress).toBe(50);
    expect(merged.some((t) => t.id === "id-9")).toBe(false);
    expect(merged.at(-1)?.id).toBe("new-1");
    // Untouched tasks keep their objects (no redraw for them).
    expect(merged[0]).toBe(list[0]);
    expect(mergeTaskBuckets(list, [], [])).toBe(list);
  });
});

describe("packed task rows (1.47.0)", () => {
  it("leave empty fields out and put them back", () => {
    const list = [task("a", { parent_id: "b" }), task("b", { description: "Hello" })];
    const packed = packTasks(list);
    expect(packed.nullKeys.sort()).toEqual(["description", "parent_id"]);
    expect("description" in packed.rows[0]!).toBe(false);
    const many = Array.from({ length: 50 }, (_, i) => task(`m-${i}`));
    expect(JSON.stringify(packTasks(many)).length).toBeLessThan(JSON.stringify(many).length * 0.9);
    const back = unpackTasks(packed);
    expect(back).toEqual(list);
    expect(back[0]!.description).toBeNull();
    expect(taskBucketHashes(back)).toEqual(taskBucketHashes(list));
    expect(unpackTasks(list)).toBe(list);
  });
});

describe("drawn rows (1.47.0)", () => {
  // Three rows: 10, 20 and 30 px tall.
  const offsets = [0, 10, 30, 60];
  it("find the first row ending below a point", () => {
    expect(firstRowEndingAfter(offsets, -50)).toBe(0);
    expect(firstRowEndingAfter(offsets, 0)).toBe(0);
    expect(firstRowEndingAfter(offsets, 10)).toBe(1);
    expect(firstRowEndingAfter(offsets, 59)).toBe(2);
    expect(firstRowEndingAfter(offsets, 60)).toBe(3);
  });
  it("find the first row starting at or below a point", () => {
    expect(firstRowStartingAt(offsets, 0)).toBe(0);
    expect(firstRowStartingAt(offsets, 30)).toBe(2);
    expect(firstRowStartingAt(offsets, 31)).toBe(3);
    expect(firstRowStartingAt(offsets, 500)).toBe(3);
  });
});

describe("Waiting on with one shared lookup (1.47.0)", () => {
  const pred = task("p", { title: "Steel", status: "in_progress" });
  const done = task("d", { title: "Survey", status: "done", progress: 100 });
  const succ = task("s", {
    dependencies: [
      { depends_on_task_id: "p", type: "FS", lag_days: 0 },
      { depends_on_task_id: "d", type: "FS", lag_days: 0 },
    ] as Task["dependencies"],
  });
  const byId = new Map([pred, done, succ].map((t) => [t.id, t]));
  it("names what still holds the task", () => {
    expect(waitingOnLabel(succ, byId, "2026-12-07")).toBe("Steel (FS)");
    expect(waitingOnLabel({ ...succ, status: "in_progress" }, byId, "2026-12-07")).toBeNull();
    expect(waitingOnLabel(pred, byId, "2026-12-07")).toBeNull();
  });
});
