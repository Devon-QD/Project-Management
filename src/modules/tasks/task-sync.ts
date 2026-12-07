/**
 * Light task lists (1.47.0).
 *
 * 1. Live updates fetch only what changed. The list's tasks are split into
 *    TASK_SYNC_BUCKETS groups by id; the browser sends one short check value
 *    per group (about 3 KB in all) and the server sends back the tasks of the
 *    groups that differ. Before, every save anywhere in the project made each
 *    open list download the whole project (about 10 MB on Orion).
 *
 *    Check values are taken over a canonical form of each task (keys sorted,
 *    empty values left out), so key order and null vs missing never count as a
 *    change: workers load rows in different orders, and packed rows (below)
 *    come back with their empty fields in another order.
 *
 * 2. Pages send packed rows: fields that are empty (null) are left out and put
 *    back in the browser, which takes about 44% off the first load.
 *
 * Pure: used by the server action and the browser.
 */
import type { Task } from "@/modules/tasks/store";

export const TASK_SYNC_BUCKETS = 256;

/** FNV-1a, 32-bit, continuing from `seed`. */
export function fnv1a(s: string, seed = 0x811c9dc5): number {
  let h = seed;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Sorted keys per object shape: most rows share one shape. */
const shapeKeys = new Map<string, string[]>();

function sortedKeys(o: object): string[] {
  const raw = Object.keys(o);
  const sig = raw.join("\u0001");
  let keys = shapeKeys.get(sig);
  if (!keys) {
    keys = raw.slice().sort();
    if (shapeKeys.size > 500) shapeKeys.clear();
    shapeKeys.set(sig, keys);
  }
  return keys;
}

/**
 * Hash of a value's canonical form, streamed (no JSON string is built):
 * keys sorted, null / undefined fields left out, strings length-prefixed.
 * About 40 ms for Orion's 5,000 tasks.
 */
export function hashValue(v: unknown, h = 0x811c9dc5): number {
  if (v === null || v === undefined) return fnv1a("n", h);
  switch (typeof v) {
    case "string":
      return fnv1a(v, fnv1a(`s${v.length}:`, h));
    case "number":
      return fnv1a(`d${v};`, h);
    case "boolean":
      return fnv1a(v ? "T" : "F", h);
    case "object": {
      if (Array.isArray(v)) {
        let a = fnv1a(`[${v.length}`, h);
        for (const x of v) a = hashValue(x, a);
        return a;
      }
      const o = v as Record<string, unknown>;
      let a = fnv1a("{", h);
      for (const k of sortedKeys(o)) {
        const x = o[k];
        if (x === null || x === undefined) continue;
        a = hashValue(x, fnv1a(k, fnv1a("k", a)));
      }
      return fnv1a("}", a);
    }
    default:
      return fnv1a(`?${String(v)}`, h);
  }
}

export function taskBucket(id: string): number {
  return fnv1a(id) % TASK_SYNC_BUCKETS;
}

/** One task's check value. `cache` keeps it per task object (browser). */
export function taskHash(task: Task, cache?: WeakMap<object, number>): number {
  const hit = cache?.get(task);
  if (hit !== undefined) return hit;
  const h = hashValue(task);
  cache?.set(task, h);
  return h;
}

/** One check value per bucket: its tasks' ids and check values, by id. */
export function taskBucketHashes(
  tasks: readonly Task[],
  cache?: WeakMap<object, number>
): string[] {
  const groups: [string, number][][] = Array.from({ length: TASK_SYNC_BUCKETS }, () => []);
  for (const t of tasks) groups[taskBucket(t.id)]!.push([t.id, taskHash(t, cache)]);
  return groups.map((g) => {
    if (!g.length) return "0";
    g.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    let h = 0x811c9dc5;
    for (const [id, x] of g) h = fnv1a(`${id}:${x.toString(36)};`, h);
    return `${h.toString(36)}.${g.length}`;
  });
}

/** Buckets whose check values differ (all of them when the shapes differ). */
export function changedBuckets(server: readonly string[], client: readonly unknown[]): number[] {
  const out: number[] = [];
  const same = client.length === server.length;
  for (let i = 0; i < server.length; i++) {
    if (!same || client[i] !== server[i]) out.push(i);
  }
  return out;
}

/**
 * The list with the given buckets replaced by the server's rows. Tasks keep
 * their place; new ones go at the end; tasks of those buckets the server no
 * longer has are dropped.
 */
export function mergeTaskBuckets(list: readonly Task[], buckets: readonly number[], rows: readonly Task[]): Task[] {
  if (!buckets.length) return list as Task[];
  const changed = new Set(buckets);
  const byId = new Map(rows.map((t) => [t.id, t]));
  const out: Task[] = [];
  const seen = new Set<string>();
  for (const t of list) {
    if (!changed.has(taskBucket(t.id))) {
      out.push(t);
      continue;
    }
    const next = byId.get(t.id);
    if (next) {
      out.push(next);
      seen.add(t.id);
    }
  }
  for (const t of rows) if (!seen.has(t.id)) out.push(t);
  return out;
}

/** Rows without their empty (null) fields; `nullKeys` puts them back. */
export type PackedTasks = {
  packed: 1;
  nullKeys: string[];
  rows: Partial<Task>[];
};

export function packTasks(tasks: readonly Task[]): PackedTasks {
  const nullKeys = new Set<string>();
  const rows = tasks.map((t) => {
    const row: Record<string, unknown> = {};
    for (const k in t) {
      const v = (t as Record<string, unknown>)[k];
      if (v === null) nullKeys.add(k);
      else row[k] = v;
    }
    return row as Partial<Task>;
  });
  return { packed: 1, nullKeys: [...nullKeys], rows };
}

export function isPackedTasks(v: unknown): v is PackedTasks {
  return !!v && typeof v === "object" && !Array.isArray(v) && (v as PackedTasks).packed === 1;
}

export function unpackTasks(v: readonly Task[] | PackedTasks): Task[] {
  if (!isPackedTasks(v)) return v as Task[];
  const empty: Record<string, null> = {};
  for (const k of v.nullKeys) empty[k] = null;
  return v.rows.map((row) => ({ ...empty, ...row }) as Task);
}
