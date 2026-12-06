/**
 * Calculated schedule snapshots (Phase 7): keep what the engines worked out
 * for a project and hand it back while the inputs are the same.
 *
 * - **Key.** A snapshot is valid for one digest of the engine's exact input
 *   (`inputsDigest`: SHA-256 over a canonical walk of the value) and one
 *   engine version (`CALC_ENGINE_VERSION`, raised whenever an engine's
 *   mathematics change). The engines are pure, so the same input always
 *   gives the same answer: a matching snapshot is the answer, not an
 *   approximation of it. Anything that changes an input (a date, a link, a
 *   calendar exception, an assignment, today's date where it counts)
 *   changes the digest, so there is nothing to invalidate by hand.
 * - **Tiers.** Each worker keeps recent snapshots in memory (a small LRU).
 *   Slow calculations are also written to Postgres (`SnapshotStore`), so the
 *   other workers and a restarted server reuse them.
 * - **One calculation at a time.** Requests for the same key in a worker
 *   share one promise; across workers the store's `exclusive` lets one
 *   worker calculate while the others wait briefly for its row.
 * - **Stale.** A stored snapshot whose digest no longer matches is stale. By
 *   default it is never returned; `allowStale` returns it marked `stale:
 *   true` and refreshes in the background, for views that would rather show
 *   the last result at once (and say so) than wait.
 *
 * Server only (node:crypto).
 */
import { createHash } from "node:crypto";

/** Raise when any cached engine's results change for the same input. */
export const CALC_ENGINE_VERSION = 1;

export type Snapshot<T = unknown> = {
  projectId: string;
  kind: string;
  digest: string;
  engine: number;
  computedAt: string;
  /** Time the calculation took (ms). */
  ms: number;
  value: T;
};

export type SnapshotSource = "memory" | "database" | "computed" | "stale";

export type CalcOutcome<T> = {
  value: T;
  source: SnapshotSource;
  stale: boolean;
  snapshot: Snapshot<T>;
};

/** Where snapshots outlive one worker (Postgres in production). */
export type SnapshotStore = {
  read(projectId: string, kind: string): Promise<Snapshot | null>;
  write(snapshot: Snapshot): Promise<void>;
  /**
   * Run `fn` as the only calculation of this key across workers when the
   * lock is free (returns `{ ran: true }`); when another worker holds it,
   * return `{ ran: false }` without running `fn`.
   */
  exclusive<T>(projectId: string, kind: string, fn: () => Promise<T>): Promise<{ ran: true; value: T } | { ran: false }>;
};

// ------------------------------------------------------------------ digest

/**
 * SHA-256 of a value's content: key order does not matter, numbers keep
 * their exact value (NaN, −0 and ±Infinity included), and an object met
 * twice is written once and referred to after (calendars shared by
 * thousands of tasks cost one walk). Functions and symbols are refused:
 * a digest must cover everything the calculation reads.
 */
export function inputsDigest(value: unknown): string {
  const hash = createHash("sha256");
  const seen = new Map<object, number>();
  let buf = "";
  const put = (s: string) => {
    buf += s;
    if (buf.length > 65_536) {
      hash.update(buf);
      buf = "";
    }
  };
  const walk = (v: unknown): void => {
    if (v === null) return put("n");
    switch (typeof v) {
      case "undefined":
        return put("u");
      case "boolean":
        return put(v ? "T" : "F");
      case "number":
        return put(Object.is(v, -0) ? "d-0;" : `d${v};`);
      case "bigint":
        return put(`b${v};`);
      case "string":
        put(`s${v.length}:`);
        return put(v);
      case "object": {
        const ref = seen.get(v);
        if (ref != null) return put(`r${ref};`);
        seen.set(v, seen.size);
        if (Array.isArray(v)) {
          put(`a${v.length}[`);
          for (const x of v) walk(x);
          return put("]");
        }
        if (v instanceof Map) {
          const entries = [...v.entries()].map(([k, x]) => [inputsDigest(k), x] as const).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
          put(`m${entries.length}{`);
          for (const [k, x] of entries) {
            put(`k${k}`);
            walk(x);
          }
          return put("}");
        }
        if (v instanceof Set) {
          const items = [...v].map((x) => inputsDigest(x)).sort();
          return put(`S${items.length}{${items.join(",")}}`);
        }
        if (v instanceof Date) return put(`D${v.getTime()};`);
        const keys = Object.keys(v).sort();
        put(`o${keys.length}{`);
        for (const k of keys) {
          put(`k${k.length}:${k}`);
          walk((v as Record<string, unknown>)[k]);
        }
        return put("}");
      }
      default:
        throw new TypeError(`inputsDigest cannot cover a ${typeof v}`);
    }
  };
  walk(value);
  hash.update(buf);
  return hash.digest("base64url");
}

// ------------------------------------------------------------------ memory tier

type MemoryEntry = Snapshot & { bytes: number };

type CacheGlobal = typeof globalThis & {
  [k: symbol]: unknown;
};
const MEM_KEY = Symbol.for("pm-tu.calc-cache.memory");
const FLIGHT_KEY = Symbol.for("pm-tu.calc-cache.flights");

/** Most snapshots a worker keeps in memory. */
const MEMORY_ENTRIES = 24;
/** Most bytes of snapshots a worker keeps in memory (as reported by `sizeOf`). */
const MEMORY_BYTES = 96 * 1024 * 1024;

function memory(): Map<string, MemoryEntry> {
  const g = globalThis as CacheGlobal;
  return ((g[MEM_KEY] as Map<string, MemoryEntry> | undefined) ??= new Map()) as Map<string, MemoryEntry>;
}

function flights(): Map<string, Promise<CalcOutcome<unknown>>> {
  const g = globalThis as CacheGlobal;
  return ((g[FLIGHT_KEY] as Map<string, Promise<CalcOutcome<unknown>>> | undefined) ??= new Map()) as Map<
    string,
    Promise<CalcOutcome<unknown>>
  >;
}

const keyOf = (projectId: string, kind: string) => `${projectId}\u0000${kind}`;

function remember(entry: Snapshot, bytes = 0) {
  const mem = memory();
  const key = keyOf(entry.projectId, entry.kind);
  mem.delete(key);
  // A single snapshot over the whole budget is not kept in memory (the
  // store still has it).
  if (bytes > MEMORY_BYTES) return;
  mem.set(key, { ...entry, bytes });
  let total = 0;
  for (const e of mem.values()) total += e.bytes;
  while (mem.size > MEMORY_ENTRIES || total > MEMORY_BYTES) {
    const [oldest, e] = mem.entries().next().value!;
    mem.delete(oldest);
    total -= e.bytes;
  }
}

function recall(projectId: string, kind: string): MemoryEntry | null {
  const mem = memory();
  const key = keyOf(projectId, kind);
  const hit = mem.get(key);
  if (!hit) return null;
  // Most recently used last.
  mem.delete(key);
  mem.set(key, hit);
  return hit;
}

/** Drop a project's snapshots from this worker (tests; a project deleted). */
export function forgetProjectCalcs(projectId?: string) {
  const mem = memory();
  for (const key of [...mem.keys()]) if (!projectId || key.startsWith(`${projectId}\u0000`)) mem.delete(key);
}

/** What this worker holds (health page, tests). */
export function calcCacheStats() {
  let bytes = 0;
  for (const e of memory().values()) bytes += e.bytes;
  return { entries: memory().size, bytes, inFlight: flights().size, limit: MEMORY_ENTRIES, byteLimit: MEMORY_BYTES };
}

// ------------------------------------------------------------------ cachedCalc

export type CachedCalcOptions = {
  store?: SnapshotStore | null;
  /** Write to the store only when the calculation took at least this long (ms). */
  storeAfterMs?: number;
  /** Return a stale stored snapshot at once (marked) and refresh in the background. */
  allowStale?: boolean;
  /** How long to wait for another worker's calculation before doing it here (ms). */
  waitMs?: number;
  /** A result's approximate size in bytes, for the per-worker memory budget. */
  sizeOf?: (value: unknown) => number;
};

/** The snapshot answers this digest on this engine version (not a type guard: "not fresh" may still be a snapshot). */
function freshFor<S extends Snapshot>(s: S | null | undefined, digest: string): S | null {
  return s && s.digest === digest && s.engine === CALC_ENGINE_VERSION ? s : null;
}

/**
 * The snapshot of `kind` for this project and input digest: from memory,
 * else the store, else `compute()` (once per worker and, with a store,
 * normally once across workers). See the file comment.
 */
export async function cachedCalc<T>(
  projectId: string,
  kind: string,
  digest: string,
  compute: () => T | Promise<T>,
  opts: CachedCalcOptions = {}
): Promise<CalcOutcome<T>> {
  const size = (v: unknown) => {
    try {
      return Math.max(0, opts.sizeOf?.(v) ?? 0);
    } catch {
      return 0;
    }
  };
  const hit = recall(projectId, kind);
  const memHit = freshFor(hit, digest);
  if (memHit) {
    return { value: memHit.value as T, source: "memory", stale: false, snapshot: memHit as Snapshot<T> };
  }
  const flightKey = `${keyOf(projectId, kind)}\u0000${digest}`;
  const running = flights().get(flightKey);
  if (running) return (await running) as CalcOutcome<T>;

  const run = (async (): Promise<CalcOutcome<T>> => {
    const store = opts.store ?? null;
    let stored: Snapshot | null = null;
    if (store) {
      stored = await store.read(projectId, kind).catch(() => null);
      const dbHit = freshFor(stored, digest);
      if (dbHit) {
        remember(dbHit, size(dbHit.value));
        return { value: dbHit.value as T, source: "database", stale: false, snapshot: dbHit as Snapshot<T> };
      }
    }
    const calculate = async (): Promise<Snapshot<T>> => {
      const t0 = performance.now();
      const value = await compute();
      const snap: Snapshot<T> = {
        projectId,
        kind,
        digest,
        engine: CALC_ENGINE_VERSION,
        computedAt: new Date().toISOString(),
        ms: Math.round((performance.now() - t0) * 10) / 10,
        value,
      };
      remember(snap, size(value));
      if (store && snap.ms >= (opts.storeAfterMs ?? 0)) await store.write(snap).catch(() => {});
      return snap;
    };
    const computeShared = async (): Promise<CalcOutcome<T>> => {
      if (!store) {
        const snap = await calculate();
        return { value: snap.value, source: "computed", stale: false, snapshot: snap };
      }
      const res = await store
        .exclusive(projectId, kind, async () => {
          // Another worker may have finished while we waited for the lock.
          const again = freshFor(await store.read(projectId, kind).catch(() => null), digest);
          if (again) return { snap: again as Snapshot<T>, source: "database" as const };
          return { snap: await calculate(), source: "computed" as const };
        })
        .catch(() => ({ ran: false as const }));
      if (res.ran) {
        if (res.value.source === "database") remember(res.value.snap, size(res.value.snap.value));
        return { value: res.value.snap.value, source: res.value.source, stale: false, snapshot: res.value.snap };
      }
      // Someone else is calculating this key: wait a little for their row.
      const until = Date.now() + (opts.waitMs ?? 3000);
      while (Date.now() < until) {
        await new Promise((r) => setTimeout(r, 60));
        const theirs = freshFor(await store.read(projectId, kind).catch(() => null), digest);
        if (theirs) {
          remember(theirs, size(theirs.value));
          return { value: theirs.value as T, source: "database", stale: false, snapshot: theirs as Snapshot<T> };
        }
      }
      const snap = await calculate();
      return { value: snap.value, source: "computed", stale: false, snapshot: snap };
    };

    const old = stored ?? hit;
    if (opts.allowStale && old && old.engine === CALC_ENGINE_VERSION) {
      // Show the last result now (marked stale) and bring it up to date;
      // later requests for this digest wait for that refresh.
      const refresh = computeShared();
      flights().set(flightKey, refresh as Promise<CalcOutcome<unknown>>);
      void refresh
        .catch(() => {})
        .finally(() => {
          if (flights().get(flightKey) === refresh) flights().delete(flightKey);
        });
      return { value: old.value as T, source: "stale", stale: true, snapshot: old as Snapshot<T> };
    }
    return computeShared();
  })();

  flights().set(flightKey, run as Promise<CalcOutcome<unknown>>);
  try {
    return await run;
  } finally {
    if (flights().get(flightKey) === run) flights().delete(flightKey);
  }
}

/**
 * The memory tier alone, for synchronous callers (the same LRU, key and
 * engine-version rules as `cachedCalc`, without the store or waiting): the
 * snapshot when this worker has one for the digest, else `compute()`.
 */
export function cachedCalcSync<T>(
  projectId: string,
  kind: string,
  digest: string,
  compute: () => T,
  opts: Pick<CachedCalcOptions, "sizeOf"> = {}
): CalcOutcome<T> {
  const hit = freshFor(recall(projectId, kind), digest);
  if (hit) return { value: hit.value as T, source: "memory", stale: false, snapshot: hit as Snapshot<T> };
  const t0 = performance.now();
  const value = compute();
  const snap: Snapshot<T> = {
    projectId,
    kind,
    digest,
    engine: CALC_ENGINE_VERSION,
    computedAt: new Date().toISOString(),
    ms: Math.round((performance.now() - t0) * 10) / 10,
    value,
  };
  let bytes = 0;
  try {
    bytes = Math.max(0, opts.sizeOf?.(value) ?? 0);
  } catch {
    bytes = 0;
  }
  remember(snap, bytes);
  return { value, source: "computed", stale: false, snapshot: snap };
}
