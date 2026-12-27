/**
 * Process-wide persisted state containers.
 *
 * Stores call persistentArray / persistentMap / persistentRecord once at
 * module scope. Containers live on globalThis so every Next.js bundle layer
 * (RSC, server actions, route handlers) shares one instance. When the DB
 * snapshot has been loaded (instrumentation boot) a container starts from
 * DB rows; otherwise from `init()` (tests, `next build`, DATA_BACKEND=memory).
 * The sync engine (sync.ts) diffs containers against the DB and writes
 * every change through.
 */

import { skipsSampleData } from "@/lib/install/config";
import {
  ENTITY_SPECS,
  PROMOTED_COLLECTION_KEYS,
  SPEC_BY_KEY,
} from "@/lib/persistence/schema";

export type Row = Record<string, unknown>;

export type PersistedContainer =
  | { kind: "array"; key: string; value: Row[]; init?: () => Row[] }
  | {
      kind: "map";
      key: string;
      value: Map<string, Row>;
      init?: () => Map<string, Row>;
    }
  | { kind: "record"; key: string; value: Row; init?: () => Row };

export type PendingAudit = {
  occurred_at: string;
  org_id: string | null;
  actor_id: string | null;
  actor_name: string | null;
  actor_email: string | null;
  actor_role: string | null;
  action: string;
  source: "action" | "auth" | "event";
  event_key: string | null;
  entity_type: string;
  entity_id: string | null;
  entity_label: string | null;
  project_id: string | null;
  before_data: unknown;
  after_data: unknown;
  changed_fields: string[];
  ip: string | null;
  user_agent: string | null;
  session_id: string | null;
  request_id: string | null;
  metadata: Record<string, unknown>;
};

export type DemoSeedMode = "unset" | "first-empty" | "live";

type PersistGlobal = {
  /** Rows loaded from the DB at boot, keyed by collection key. */
  snapshot: Map<string, Row[]> | null;
  /** Collection keys that have ever been written to the DB. */
  initialized: Set<string>;
  containers: Map<string, PersistedContainer>;
  pendingAudit: PendingAudit[];
  /** Collection keys this process mutated since the last successful flush. */
  touched: Set<string>;
  /**
   * Counts every mark, so a flush clears only the marks it read: an edit
   * made while a save is being written keeps its mark for the next pass.
   */
  touchSeq: Map<string, number>;
  /** Fires the sync engine soon after a write; set by sync.ts at boot. */
  kick: (() => void) | null;
  /**
   * Locked once the DB snapshot is loaded. `live` means `.data` already had
   * rows — demo `init()` / ensure*Seed must not insert sample data.
   */
  demoSeedMode: DemoSeedMode;
  /**
   * True from the start of `bootPersistence` until seed mode is locked.
   * Next may import stores / run layouts before the snapshot is ready;
   * while this is set, `init()` demo rows must not be materialised.
   */
  hydrationPending: boolean;
  /**
   * Collection keys currently materialised in this worker's RAM. Postgres
   * SQL SoT keys can be evicted while idle so 6 workers do not each keep
   * a full copy; `ensureSqlSotHydrated` reloads them on the next request.
   */
  hydrated: Set<string>;
  /** SQL SoT keys dropped from RAM; computeOps must not treat them as deletes. */
  sotEvicted: Set<string>;
};

const GLOBAL_KEY = Symbol.for("pm-tu.persistence");

export function persistGlobal(): PersistGlobal {
  const g = globalThis as typeof globalThis & { [GLOBAL_KEY]?: PersistGlobal };
  if (!g[GLOBAL_KEY]) {
    g[GLOBAL_KEY] = {
      snapshot: null,
      initialized: new Set(),
      containers: new Map(),
      pendingAudit: [],
      touched: new Set(),
      touchSeq: new Map(),
      kick: null,
      demoSeedMode: "unset",
      hydrationPending: false,
      hydrated: new Set(),
      sotEvicted: new Set(),
    };
  }
  const cur = g[GLOBAL_KEY]!;
  if (!cur.touched) cur.touched = new Set();
  if (!cur.touchSeq) cur.touchSeq = new Map();
  if (!cur.hydrated) cur.hydrated = new Set();
  if (!cur.sotEvicted) cur.sotEvicted = new Set();
  return cur;
}

/** Mark a collection dirty on this worker so SQL SoT caches are not flushed stale. */
export function touch(key: string) {
  const g = persistGlobal();
  g.touched.add(key);
  g.touchSeq.set(key, (g.touchSeq.get(key) ?? 0) + 1);
  touchKick = true;
  try {
    g.kick?.();
  } finally {
    touchKick = false;
  }
}

let touchKick = false;

/**
 * True while kick() is called from touch(key). A bare kick() (stores that do
 * not name their collection) must diff every collection; otherwise a
 * touch("tasks") in the same request limited the flush to tasks and silently
 * skipped the kicked rows (imported calendars → tasks FK-failed → dropped).
 */
export function isTouchKick() {
  return touchKick;
}

function hasLivePersistedData(): boolean {
  const g = persistGlobal();
  if (g.initialized.size > 0) return true;
  if (!g.snapshot) return false;
  for (const [key, rows] of g.snapshot) {
    if (!rows.length) continue;
    const spec = SPEC_BY_KEY.get(key);
    if (spec?.reference || spec?.lookup) continue;
    return true;
  }
  return false;
}

/**
 * Freeze first-empty vs live after the snapshot is loaded and before stores
 * run. Stays `first-empty` for this process even after the first flush writes
 * `persisted_collections`, so request-time ensure*Seed still runs once.
 * A customer install (`PM_TU_PROVISION=customer`) is always `live`: its empty
 * database must never get the sample users or projects.
 */
export function lockDemoSeedMode(): DemoSeedMode {
  const g = persistGlobal();
  if (g.demoSeedMode !== "unset") return g.demoSeedMode;
  g.demoSeedMode =
    skipsSampleData() || hasLivePersistedData() ? "live" : "first-empty";
  return g.demoSeedMode;
}

export function demoSeedMode(): DemoSeedMode {
  return persistGlobal().demoSeedMode;
}

/**
 * Demo / sample rows are allowed only on a first-empty database.
 * While `bootPersistence` is in flight (`hydrationPending`), this is false so
 * a layout that runs before the snapshot cannot insert CHAG-01.
 * Live postgres (`PM_TU_REQUIRE_PG=1`) also denies the unset window so a
 * cluster worker cannot insert QSL/CAP/CMU/DEMO before lockDemoSeedMode.
 * Tests / memory / `next build` have no snapshot and no boot — still allowed.
 */
export function allowDemoSeed() {
  const g = persistGlobal();
  // Customer / standalone installs never seed, even before the snapshot loads.
  if (skipsSampleData()) return false;
  if (g.demoSeedMode === "live") return false;
  if (g.demoSeedMode === "first-empty") return true;
  if (g.hydrationPending) return false;
  if (g.snapshot) return lockDemoSeedMode() === "first-empty";
  if (process.env.PM_TU_REQUIRE_PG === "1") return false;
  return true;
}

/**
 * True = do not insert demo rows.
 * - `live`: mark the flag so later boots stay skipped.
 * - booting (`hydrationPending` / live postgres unset): skip insert but do
 *   not mark — first-empty seed still runs once hydration locks the mode.
 */
export function skipDemoSeed(flag: string): boolean {
  if (isSeeded(flag)) return true;
  if (allowDemoSeed()) return false;
  if (persistGlobal().demoSeedMode === "live") markSeeded(flag);
  return true;
}

/** Feature-QA / sample project codes that must never land on a live DB. */
export const SAMPLE_QA_PROJECT_CODE_RE =
  /^(QSL|QNA|CAP|CMU|DEMO)([_-].*)?$/i;

export function isSampleQaProjectCode(code: string | null | undefined) {
  const c = (code ?? "").trim();
  if (!c) return false;
  return SAMPLE_QA_PROJECT_CODE_RE.test(c);
}

export class SampleQaProjectError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(
      `Refusing sample/QA project code ${code} on a live database (seed only a first-empty DB)`
    );
    this.name = "SampleQaProjectError";
    this.code = code;
  }
}

/**
 * True = do not insert this QSL- / QNA- / CAP- / CMU- / DEMO project.
 * Uses skipDemoSeed so live / booting skip and first-empty / tests still seed.
 */
export function skipSampleQaProjectInsert(code: string | null | undefined) {
  if (!isSampleQaProjectCode(code)) return false;
  return skipDemoSeed("demo.sample-qa-projects");
}

/**
 * Replace containers created before hydration (Next importing routes/stores
 * ahead of instrumentation) so their demo `init()` rows are not flushed.
 */
export function rehydrateContainersFromSnapshot(keys?: Set<string>) {
  const g = persistGlobal();
  if (!g.snapshot) return;
  for (const c of g.containers.values()) {
    if (keys && !keys.has(c.key)) continue;
    const spec = SPEC_BY_KEY.get(c.key);
    if (spec?.reference) continue;
    // Evicted key with no reloaded snapshot: do not splice [] and mark hydrated.
    // That is the RAM-miss that blanks portfolio after LISTEN/NOTIFY + refresh.
    if (g.sotEvicted.has(c.key) && !g.snapshot.has(c.key)) continue;
    const rows = fromSnapshot(c.key);
    if (rows === null) {
      applyStoredInit(c);
      continue;
    }
    if (c.kind === "array") {
      c.value.splice(0, c.value.length, ...rows);
      // One array in RAM: snapshot points at the live container.
      g.snapshot.set(c.key, c.value);
    } else if (c.kind === "map") {
      const keyOf =
        spec?.mapKey ?? ((r: Row) => String(r[spec?.pk ?? "id"]));
      c.value.clear();
      for (const row of rows) c.value.set(keyOf(row), row);
    } else {
      for (const k of Object.keys(c.value)) delete c.value[k];
      if (rows[0]) {
        const copy = { ...rows[0] };
        delete copy.id;
        Object.assign(c.value, copy);
      }
    }
    g.hydrated.add(c.key);
    g.sotEvicted.delete(c.key);
  }
  attachPromotedChildren(keys);
}

/**
 * A collection no store has opened in this worker has no container for a
 * reload to refill, so rehydrate never cleared its evicted mark. Once its rows
 * are in the snapshot (a container opened later starts from them) it is not
 * evicted any more. Before 1.30.1 such keys looked evicted forever and every
 * request reloaded them, then re-attached children to every parent row.
 */
export function clearEvictionOfUnopened(keys: Iterable<string>) {
  const g = persistGlobal();
  if (!g.snapshot) return;
  for (const key of keys) {
    if (!g.containers.has(key) && g.snapshot.has(key)) g.sotEvicted.delete(key);
  }
}

/** First-empty DB: replay `init()` into a boot-time empty placeholder. */
function applyStoredInit(c: PersistedContainer) {
  if (!c.init) return;
  if (c.kind === "array") {
    if (c.value.length) return;
    c.value.push(...c.init());
  } else if (c.kind === "map") {
    if (c.value.size) return;
    for (const [k, v] of c.init()) c.value.set(k, v);
  } else if (Object.keys(c.value).length === 0) {
    Object.assign(c.value, c.init());
    delete c.value.id;
  }
}

/**
 * Snapshot rows for a key. `null` means "use init()" (first empty DB / tests).
 * On a live DB, a collection that is not in `persisted_collections` starts
 * empty rather than from demo `init()`.
 */
function fromSnapshot(key: string): Row[] | null {
  const g = persistGlobal();
  if (!g.snapshot) {
    // Production boot: Next can import stores before the snapshot lands.
    // Empty placeholders are filled by rehydrate (live rows or first-empty init).
    if (g.hydrationPending) return [];
    return null;
  }
  if (PROMOTED_COLLECTION_KEYS.has(key) && g.snapshot.has(key)) {
    return g.snapshot.get(key) ?? [];
  }
  if (g.initialized.has(key)) return g.snapshot.get(key) ?? [];
  if (g.demoSeedMode === "live" || hasLivePersistedData()) return [];
  return null;
}

/**
 * Copy promoted sibling collections onto parent read-model fields.
 * Persistence writes those child tables from the sibling arrays, not from
 * nested parent properties.
 *
 * `keys` limits the work to parents whose own collection or a child
 * collection is among them (what a reload just replaced). Without it every
 * parent is rebuilt. Rebuilding all of them on each request's reload of one
 * small table cost seconds once a project had thousands of tasks (1.30.1).
 */
export function attachPromotedChildren(keys?: ReadonlySet<string>) {
  const g = persistGlobal();
  for (const spec of ENTITY_SPECS) {
    if (
      keys &&
      !keys.has(spec.key) &&
      !(spec.children ?? []).some((c) => c.collectionKey && keys.has(c.collectionKey))
    ) {
      continue;
    }
    const parent = g.containers.get(spec.key);
    if (!parent || parent.kind !== "array") continue;
    for (const child of spec.children ?? []) {
      if (!child.collectionKey) continue;
      const sib = g.containers.get(child.collectionKey);
      const sibRows = sib?.kind === "array" ? sib.value : [];
      const byParent = new Map<string, Row[]>();
      for (const r of sibRows) {
        const pid = String(r[child.parentColumn] ?? "");
        if (!pid) continue;
        const list = byParent.get(pid) ?? [];
        list.push(r);
        byParent.set(pid, list);
      }
      for (const row of parent.value) {
        const id = String(row[spec.pk]);
        const list = byParent.get(id) ?? [];
        if (child.kind === "scalar") {
          row[child.field] = list.map((c) => c[child.valueColumn]);
        } else if (child.kind === "kv") {
          row[child.field] = Object.fromEntries(
            list.map((c) => [
              String(c[child.keyColumn]),
              c[child.valueColumn] ?? "",
            ])
          );
        } else {
          row[child.field] = list.map((c) => {
            const o: Row = {};
            for (const col of Object.keys(child.columns)) o[col] = c[col] ?? null;
            return o;
          });
        }
      }
    }
  }
}

export function persistentArray<T extends object>(
  key: string,
  init: () => T[]
): T[] {
  const g = persistGlobal();
  const existing = g.containers.get(key);
  if (existing?.kind === "array") {
    if (!existing.init) existing.init = () => init() as unknown as Row[];
    return existing.value as unknown as T[];
  }
  const rows = SPEC_BY_KEY.get(key)?.reference ? null : fromSnapshot(key);
  const value = (rows ? [...rows] : init()) as T[];
  g.containers.set(key, {
    kind: "array",
    key,
    value: value as unknown as Row[],
    init: () => init() as unknown as Row[],
  });
  if (PROMOTED_COLLECTION_KEYS.has(key)) attachPromotedChildren(new Set([key]));
  return value;
}

export function persistentMap<V extends object>(
  key: string,
  init: () => Map<string, V>,
  keyOf: (row: V) => string
): Map<string, V> {
  const g = persistGlobal();
  const existing = g.containers.get(key);
  if (existing?.kind === "map") {
    if (!existing.init)
      existing.init = () => init() as unknown as Map<string, Row>;
    return existing.value as unknown as Map<string, V>;
  }
  const rows = fromSnapshot(key);
  const value = rows
    ? new Map(rows.map((r) => [keyOf(r as V), r as V]))
    : init();
  g.containers.set(key, {
    kind: "map",
    key,
    value: value as unknown as Map<string, Row>,
    init: () => init() as unknown as Map<string, Row>,
  });
  return value;
}

/** Singleton row (e.g. calendar sync). Mutate in place with Object.assign. */
export function persistentRecord<T extends object>(
  key: string,
  init: () => T
): T {
  const g = persistGlobal();
  const existing = g.containers.get(key);
  if (existing?.kind === "record") {
    if (!existing.init) existing.init = () => init() as unknown as Row;
    return existing.value as unknown as T;
  }
  const rows = fromSnapshot(key);
  const value = (rows?.[0] ? { ...rows[0] } : init()) as T;
  delete (value as Row).id;
  g.containers.set(key, {
    kind: "record",
    key,
    value: value as unknown as Row,
    init: () => init() as unknown as Row,
  });
  return value;
}

type SequenceRow = { name: string; value: number };

/** Monotonic counter persisted in `sequences` (returns current, then increments). */
export function nextSequence(name: string, start = 1): number {
  const seqs = persistentMap<SequenceRow>(
    "sequences",
    () => new Map(),
    (r) => r.name
  );
  const row = seqs.get(name) ?? { name, value: start };
  const current = Number(row.value) || start;
  seqs.set(name, { name, value: current + 1 });
  touch("sequences");
  return current;
}

type SeedFlagRow = { name: string; seeded_at: string };

function seedFlags() {
  return persistentMap<SeedFlagRow>(
    "seed_flags",
    () => new Map(),
    (r) => r.name
  );
}

export function isSeeded(name: string) {
  return seedFlags().has(name);
}

export function clearSeeded(name: string) {
  if (seedFlags().delete(name)) touch("seed_flags");
}

export function markSeeded(name: string) {
  seedFlags().set(name, { name, seeded_at: new Date().toISOString() });
  touch("seed_flags");
}

export function enqueueAudit(row: PendingAudit) {
  persistGlobal().pendingAudit.push(row);
}

export function isPersistenceActive() {
  return persistGlobal().snapshot !== null;
}
